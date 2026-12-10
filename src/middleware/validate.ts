import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';

/**
 * Validates req.body against a Zod schema and replaces req.body with
 * the parsed (trimmed/typed) output, returning structured 400 errors on failure.
 */
export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      res.status(400).json({
        error: details[0]?.message || 'Invalid request payload',
        details,
      });
      return;
    }
    req.body = parsed.data;
    next();
  };
}
