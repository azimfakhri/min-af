import workerUrl from '../workers/encoder.worker.ts?worker&url';
import { CANCELLED, OUT_OF_MEMORY, WORKER_START_FAILED, type Failure, type JobRequest, type JobResponse, type WorkerReady } from '../workers/protocol';

interface Slot {
  worker: Worker;
  jobId: string | null;
  /** The worker's script has loaded. */
  started: boolean;
}

interface Pending {
  job: JobRequest;
  cost: number;
  /** The 'resize' job whose pixels this one encodes. */
  after?: string;
  resolve: (r: JobResponse) => void;
}

interface Running {
  slot: Slot;
  cost: number;
  resolve: (r: JobResponse) => void;
}

export type WorkerFactory = () => Worker;

/**
 * Start the encoder worker from `url` (default: the bundled worker).
 * Browsers refuse cross-origin worker scripts, so when the library is served from a CDN
 * we start a same-origin blob worker that imports the real one (its WASM then resolves against the CDN).
 */
export function startWorker(url: string = workerUrl): Worker {
  const abs = new URL(url, typeof location !== 'undefined' ? location.href : undefined);
  if (typeof location === 'undefined' || abs.origin === location.origin) return new Worker(abs, { type: 'module' });
  const shim = URL.createObjectURL(new Blob([`import ${JSON.stringify(abs.href)};`], { type: 'text/javascript' }));
  const w = new Worker(shim, { type: 'module' });
  setTimeout(() => URL.revokeObjectURL(shim), 30_000);
  return w;
}

export const defaultWorkerFactory: WorkerFactory = () => startWorker();

export function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
}

export function defaultConcurrency(): number {
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2;
  return Math.max(1, Math.min(cores - 1, isMobile() ? 2 : 4));
}

/** Megapixels of decoded source allowed in flight at once. */
export function defaultBudgetMP(): number {
  return isMobile() ? 50 : 150;
}

export interface PoolOptions {
  concurrency?: number;
  budgetMP?: number;
  /** Self-hosted copy of the encoder worker (its .wasm files must sit next to it). */
  workerUrl?: string;
  workerFactory?: WorkerFactory;
}

/**
 * Worker pool with a FIFO queue, per-job cancellation and a megapixel budget:
 * a job starts only if it fits in the remaining budget (or nothing else is running).
 */
export class Pool {
  private slots: Slot[] = [];
  private queue: Pending[] = [];
  private running = new Map<string, Running>();
  /** Finished 'resize' jobs whose pixels are still in memory, so they count towards the budget until released. */
  private held = new Map<string, { mp: number; followed: boolean }>();
  private size: number;
  private budget: number;
  private factory: WorkerFactory;

  constructor(opts: PoolOptions = {}) {
    // At least one worker: with none, every job would wait forever.
    this.size = Math.max(1, Math.floor(opts.concurrency ?? defaultConcurrency()) || 1);
    this.budget = opts.budgetMP ?? defaultBudgetMP();
    const url = opts.workerUrl;
    this.factory = opts.workerFactory ?? (url ? () => startWorker(url) : defaultWorkerFactory);
  }

  /**
   * `cost` is the job's decoded size in megapixels (estimate). `after` is the id of the 'resize' job whose pixels this
   * one encodes: it goes ahead of jobs that would decode another image, so started images finish first.
   */
  run(job: JobRequest, cost = 12, after?: string): Promise<JobResponse> {
    return new Promise((resolve) => {
      const entry = { job, cost, after, resolve };
      const firstDecode = after ? this.queue.findIndex((p) => !p.after) : -1;
      if (firstDecode >= 0) this.queue.splice(firstDecode, 0, entry);
      else this.queue.push(entry);
      const held = after && this.held.get(after);
      if (held) held.followed = true;
      this.pump();
    });
  }

  /** The caller has dropped the pixels a 'resize' job returned. Must be called for every one that succeeds. */
  release(id: string): void {
    if (this.held.delete(id)) this.pump();
  }

  /** Drop a queued job or kill the worker running it. Resolves its promise with a cancellation failure. */
  cancel(id: string): void {
    const qi = this.queue.findIndex((p) => p.job.id === id);
    if (qi >= 0) {
      const [p] = this.queue.splice(qi, 1);
      p.resolve({ id, ok: false, ...CANCELLED });
      return;
    }
    const r = this.running.get(id);
    if (r) {
      this.retire(r.slot);
      this.running.delete(id);
      r.resolve({ id, ok: false, ...CANCELLED });
      this.pump();
    }
  }

  /** Drop the queued encodes of a 'resize' job. Before cancelling its running ones, or each would free a worker for the next. */
  cancelQueuedAfter(id: string): void {
    const dropped = this.queue.filter((p) => p.after === id);
    this.queue = this.queue.filter((p) => p.after !== id);
    for (const p of dropped) p.resolve({ id: p.job.id, ok: false, ...CANCELLED });
  }

  cancelAll(): void {
    for (const p of this.queue.splice(0)) p.resolve({ id: p.job.id, ok: false, ...CANCELLED });
    for (const id of [...this.running.keys()]) this.cancel(id);
  }

  dispose(): void {
    this.cancelAll();
    for (const s of this.slots) s.worker.terminate();
    this.slots = [];
    this.held.clear();
  }

  /**
   * Drop a worker. Its replacement is only started when a job needs it: replacing it right away would respawn
   * forever when the worker can't load, because each idle replacement fails with no job left to end the loop.
   */
  private retire(slot: Slot): void {
    slot.worker.terminate();
    this.slots = this.slots.filter((s) => s !== slot);
  }

  private fail(slot: Slot, failure: Failure): void {
    const id = slot.jobId;
    this.retire(slot);
    if (id) {
      const r = this.running.get(id);
      this.running.delete(id);
      r?.resolve({ id, ok: false, ...failure });
    }
    this.pump();
  }

  private wire(worker: Worker, slot: Slot): Worker {
    worker.onmessage = (e: MessageEvent<JobResponse | WorkerReady>) => {
      slot.started = true;
      const data = e.data;
      if ('ready' in data) {
        this.pump();
        return;
      }
      const r = this.running.get(data.id);
      slot.jobId = null;
      if (!data.ok && data.fatal) this.retire(slot);
      if (r) {
        this.running.delete(data.id);
        if (data.ok && data.kind === 'resize') {
          this.held.set(data.id, { mp: data.sizes.reduce((n, { img }) => n + (img.width * img.height) / 1e6, 0), followed: false });
        }
        r.resolve(data);
      }
      this.pump();
    };
    worker.onerror = (e) => {
      e.preventDefault();
      this.fail(slot, slot.started ? OUT_OF_MEMORY : WORKER_START_FAILED);
    };
    worker.onmessageerror = () => this.fail(slot, { code: 'failed', error: 'Could not read the result from the image encoder.' });
    return worker;
  }

  private inFlightCost(): number {
    let n = 0;
    for (const r of this.running.values()) n += r.cost;
    return n;
  }

  private fits(next: Pending): boolean {
    const load = this.inFlightCost() + next.cost;
    // Its pixels are already held, so waiting for other held pixels could wait forever.
    if (next.after) return this.running.size === 0 || load <= this.budget;
    const held = [...this.held.values()];
    // A 'resize' job has just finished and its encodes are about to be queued: they go first.
    if (held.some((h) => !h.followed)) return false;
    return (this.running.size === 0 && held.length === 0) || load + held.reduce((n, h) => n + h.mp, 0) <= this.budget;
  }

  private pump(): void {
    while (this.queue.length) {
      const next = this.queue[0];
      if (!this.fits(next)) return;
      let slot = this.slots.find((s) => s.jobId === null);
      // One start at a time: WebKit lets workers started together skip the service worker, which breaks offline use.
      if (!slot && this.slots.some((s) => !s.started)) return;
      if (!slot && this.slots.length < this.size) {
        slot = { worker: null as unknown as Worker, jobId: null, started: false };
        try {
          slot.worker = this.wire(this.factory(), slot);
        } catch (e) {
          // Refused by the browser, or a bad `workerUrl`. The job must leave the queue, or it would block the ones behind it.
          this.queue.shift();
          const reason = e instanceof Error ? e.message : String(e);
          next.resolve({ id: next.job.id, ok: false, ...WORKER_START_FAILED, error: `${WORKER_START_FAILED.error} (${reason})` });
          continue;
        }
        this.slots.push(slot);
      }
      if (!slot) return;
      this.queue.shift();
      slot.jobId = next.job.id;
      this.running.set(next.job.id, { slot, cost: next.cost, resolve: next.resolve });
      try {
        // Pixels nobody else needs are moved, not copied.
        const { source } = next.job;
        slot.worker.postMessage(next.job, source?.last ? [source.img.data.buffer] : []);
      } catch {
        // Copying pixels can run out of memory. The job must still settle, and its worker is fine.
        slot.jobId = null;
        this.running.delete(next.job.id);
        next.resolve({ id: next.job.id, ok: false, ...OUT_OF_MEMORY });
      }
    }
  }
}
