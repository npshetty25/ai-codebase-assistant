import { Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config";

/**
 * The browser client keeps its JWT in an httpOnly cookie, so page scripts
 * (and any XSS) can't read it. API clients can still send
 * `Authorization: Bearer <token>`; login and register return the token too.
 */
export const AUTH_COOKIE = "aica_token";

/** Header the browser client sends with every request (see requireCsrfHeader). */
export const CSRF_HEADER = "x-requested-with";

const sameSite = (): "lax" | "strict" | "none" => {
  const value = env.COOKIE_SAMESITE.toLowerCase();
  return value === "strict" || value === "none" ? value : "lax";
};

function cookieOptions() {
  const site = sameSite();
  return {
    httpOnly: true,
    // SameSite=None is only accepted by browsers on Secure cookies
    secure: site === "none" || env.COOKIE_SECURE,
    sameSite: site,
    path: "/",
  };
}

/** Store the token in the auth cookie; it expires with the token. */
export function setAuthCookie(res: Response, token: string): void {
  const exp = (jwt.decode(token) as jwt.JwtPayload | null)?.exp;
  const maxAge = exp ? exp * 1000 - Date.now() : undefined;
  res.cookie(AUTH_COOKIE, token, { ...cookieOptions(), maxAge });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE, cookieOptions());
}

/** Read one cookie from a Cookie header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** The request's JWT and where it came from: a Bearer header wins over the cookie. */
export function tokenFromHeaders(headers: {
  authorization?: string;
  cookie?: string;
}): { token: string; via: "bearer" | "cookie" } | null {
  const auth = headers.authorization;
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return { token, via: "bearer" };
  }
  const cookie = readCookie(headers.cookie, AUTH_COOKIE);
  return cookie ? { token: cookie, via: "cookie" } : null;
}
