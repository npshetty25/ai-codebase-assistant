import { Request, Response, NextFunction } from "express";
import { ApiError } from "../utils";

/**
 * Minimal in-memory fixed-window rate limiter.
 * Good enough for a single server process; use a Redis-backed limiter
 * if you run more than one instance.
 */
export function rateLimit(options: { windowMs: number; max: number; message?: string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  // Drop expired entries now and then so the map can't grow forever
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, options.windowMs).unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > options.max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return next(
        new ApiError(429, options.message ?? "Too many requests. Please try again later.")
      );
    }
    next();
  };
}
