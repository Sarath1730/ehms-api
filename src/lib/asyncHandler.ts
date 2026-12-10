import type { NextFunction, Request, Response } from 'express';

/**
 * Wraps an async Express 4 route handler so rejected promises
 * are forwarded to the global error middleware via next(err).
 */
export function asyncHandler<TReq extends Request = Request>(
  fn: (req: TReq, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: TReq, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
