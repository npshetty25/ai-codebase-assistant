import { describe, it, expect, vi } from "vitest";
import type { Request, Response } from "express";
import { rateLimit } from "../src/middlewares/rateLimit";

describe("rateLimit", () => {
  it("allows up to max requests per window, then returns 429", () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 2 });
    const req = { ip: "1.2.3.4" } as Request;
    const res = { setHeader: vi.fn() } as unknown as Response;

    const results: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      limiter(req, res, (err?: unknown) => results.push(err));
    }

    expect(results[0]).toBeUndefined();
    expect(results[1]).toBeUndefined();
    expect((results[2] as { statusCode: number }).statusCode).toBe(429);
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", expect.any(Number));
  });

  it("counts each IP separately", () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 1 });
    const res = { setHeader: vi.fn() } as unknown as Response;
    const errors: unknown[] = [];

    limiter({ ip: "a" } as Request, res, (e?: unknown) => errors.push(e));
    limiter({ ip: "b" } as Request, res, (e?: unknown) => errors.push(e));

    expect(errors).toEqual([undefined, undefined]);
  });
});
