import { describe, it, expect, vi } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { INVITE_TTL_MS, inviteExpiry, activeInviteFilter, ProjectInvite } from "../src/models/ProjectInvite";

const DAY = 24 * 60 * 60 * 1000;

describe("invite expiry", () => {
  it("lasts 14 days", () => {
    expect(INVITE_TTL_MS).toBe(14 * DAY);
    expect(inviteExpiry(1000).getTime()).toBe(1000 + 14 * DAY);
  });

  it("gives new invites an expiry date", () => {
    const before = Date.now();
    const invite = new ProjectInvite({ email: "a@b.co", role: "viewer" });
    const expires = invite.expiresAt!.getTime();
    expect(expires).toBeGreaterThanOrEqual(before + INVITE_TTL_MS);
    expect(expires).toBeLessThanOrEqual(Date.now() + INVITE_TTL_MS);
  });

  it("matches pending invites that haven't expired, including old ones without expiresAt", () => {
    const now = new Date("2026-12-16T00:00:00Z");
    expect(activeInviteFilter(now)).toEqual({
      status: "pending",
      $or: [
        { expiresAt: { $gt: now } },
        { expiresAt: { $exists: false }, createdAt: { $gt: new Date(now.getTime() - 14 * DAY) } },
      ],
    });
  });
});
