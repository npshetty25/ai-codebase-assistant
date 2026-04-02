import { Request, Response, NextFunction, RequestHandler } from "express";

/**
 * Wraps an async route handler to catch rejected promises
 * and forward them to Express error middleware automatically.
 */
export const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<any>
): RequestHandler => {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
