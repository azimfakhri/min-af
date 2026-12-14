export type ErrorCode = 'unsupported' | 'too-large' | 'decode' | 'memory' | 'cancelled' | 'failed';

export class OptimizeError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'OptimizeError';
    this.code = code;
  }
}

/**
 * Not `instanceof`: a self-hosted worker under another name loads a second copy of this module with its HEIC chunk,
 * which imports the worker by its original name.
 */
export function isOptimizeError(e: unknown): e is OptimizeError {
  return e instanceof Error && e.name === 'OptimizeError' && 'code' in e;
}

/** Anything caught, as an OptimizeError. */
export function toOptimizeError(e: unknown): OptimizeError {
  return e instanceof OptimizeError ? e : new OptimizeError('failed', String(e));
}
