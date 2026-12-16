import { describe, it, expect, vi, afterEach } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import type { Request, Response } from "express";
import { readCookie, tokenFromHeaders, setAuthCookie, AUTH_COOKIE } from "../src/utils";
import { authenticate } from "../src/middlewares/auth";
import { User } from "../src/models";
import jwt from "jsonwebtoken";

afterEach(() => vi.restoreAllMocks());

describe("readCookie", () => {
  it("finds a cookie among others and decodes it", () => {
    expect(readCookie("a=1; aica_token=abc%2Edef; b=2", "aica_token")).toBe("abc.def");
    expect(readCookie("aica_token_old=x", "aica_token")).toBeUndefined();
    expect(readCookie(undefined, "aica_token")).toBeUndefined();
    expect(readCookie("aica_token=%E0%A4%A", "aica_token")).toBeUndefined();
  });
});

describe("tokenFromHeaders", () => {
  it("prefers a Bearer header over the cookie", () => {
    expect(tokenFromHeaders({ authorization: "Bearer t1", cookie: `${AUTH_COOKIE}=t2` })).toEqual({ token: "t1", via: "bearer" });
    expect(tokenFromHeaders({ cookie: `${AUTH_COOKIE}=t2` })).toEqual({ token: "t2", via: "cookie" });
    expect(tokenFromHeaders({ authorization: "Basic x" })).toBeNull();
  });
});

describe("setAuthCookie", () => {
  it("sets an httpOnly cookie that expires with the token", () => {
    const token = jwt.sign({ id: "u" }, "test-secret", { expiresIn: 3600 });
    const cookie = vi.fn();
    setAuthCookie({ cookie } as unknown as Response, token);
    const [name, value, opts] = cookie.mock.calls[0];
    expect([name, value]).toEqual([AUTH_COOKIE, token]);
    expect(opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(opts.maxAge).toBeGreaterThan(3590 * 1000);
    expect(opts.maxAge).toBeLessThanOrEqual(3600 * 1000);
  });
});

describe("authenticate", () => {
  const token = jwt.sign({ id: "507f1f77bcf86cd799439011" }, process.env.JWT_SECRET!);
  const user = { _id: "507f1f77bcf86cd799439011", name: "A" };

  function run(method: string, headers: Record<string, string>) {
    vi.spyOn(User, "findById").mockReturnValue({ select: async () => user } as any);
    const req = { method, headers } as unknown as Request;
    return new Promise<{ error?: any; req: Request }>((resolve) =>
      authenticate(req, {} as Response, (error?: any) => resolve({ error, req }))
    );
  }

  it("accepts the cookie for reads", async () => {
    const { error, req } = await run("GET", { cookie: `${AUTH_COOKIE}=${token}` });
    expect(error).toBeUndefined();
    expect(req.user).toBe(user);
  });

  it("requires X-Requested-With for cookie-authenticated writes", async () => {
    const { error } = await run("POST", { cookie: `${AUTH_COOKIE}=${token}` });
    expect(error?.statusCode).toBe(403);
    const ok = await run("POST", { cookie: `${AUTH_COOKIE}=${token}`, "x-requested-with": "XMLHttpRequest" });
    expect(ok.error).toBeUndefined();
  });

  it("doesn't require the header with a Bearer token", async () => {
    const { error } = await run("DELETE", { authorization: `Bearer ${token}` });
    expect(error).toBeUndefined();
  });

  it("rejects missing and invalid tokens with 401", async () => {
    expect((await run("GET", {})).error?.statusCode).toBe(401);
    expect((await run("GET", { cookie: `${AUTH_COOKIE}=garbage` })).error?.statusCode).toBe(401);
  });
});
