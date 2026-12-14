export type ErrorCode = 'unsupported' | 'too-large' | 'decode' | 'memory' | 'cancelled' | 'failed';

export class OptimizeError extends Error {
  code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'OptimizeError';
    this.code = code;
  }
}

/** Anything caught, as an OptimizeError. */
export function toOptimizeError(e: unknown): OptimizeError {
  return e instanceof OptimizeError ? e : new OptimizeError('failed', String(e));
}
