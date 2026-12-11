import { describe, it, expect, vi } from "vitest";
import { Types } from "mongoose";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { roleOf, hasRole, accessibleProjectsFilter, getProjectAccess } from "../src/services/projectAccess";
import { parseInviteEmail, parseMemberRole } from "../src/controllers/memberController";
import type { IProject } from "../src/models";

const owner = new Types.ObjectId();
const editor = new Types.ObjectId();
const viewer = new Types.ObjectId();
const stranger = new Types.ObjectId();

const project = {
  owner,
  members: [
    { user: editor, role: "editor", addedAt: new Date() },
    { user: viewer, role: "viewer", addedAt: new Date() },
  ],
} as unknown as Pick<IProject, "owner" | "members">;

describe("roleOf", () => {
  it("finds the owner and members, by ObjectId or string", () => {
    expect(roleOf(project, owner)).toBe("owner");
    expect(roleOf(project, String(editor))).toBe("editor");
    expect(roleOf(project, viewer)).toBe("viewer");
    expect(roleOf(project, stranger)).toBeNull();
  });

  it("handles projects created before sharing existed (no members field)", () => {
    expect(roleOf({ owner } as unknown as IProject, viewer)).toBeNull();
  });
});

describe("hasRole", () => {
  it("ranks owner > editor > viewer", () => {
    expect(hasRole("owner", "editor")).toBe(true);
    expect(hasRole("editor", "editor")).toBe(true);
    expect(hasRole("viewer", "editor")).toBe(false);
    expect(hasRole("editor", "owner")).toBe(false);
    expect(hasRole("viewer", "viewer")).toBe(true);
    expect(hasRole(null, "viewer")).toBe(false);
  });
});

describe("accessibleProjectsFilter", () => {
  it("matches owned and shared projects", () => {
    expect(accessibleProjectsFilter(viewer)).toEqual({
      $or: [{ owner: viewer }, { "members.user": viewer }],
    });
  });
});

describe("getProjectAccess", () => {
  it("rejects malformed ids with 404 before touching the database", async () => {
    await expect(getProjectAccess("../etc", owner)).rejects.toMatchObject({ statusCode: 404 });
    await expect(getProjectAccess(123, owner)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("invite input validation", () => {
  it("normalizes valid emails", () => {
    expect(parseInviteEmail("  Dana@Example.COM ")).toBe("dana@example.com");
  });

  it("rejects invalid emails", () => {
    for (const bad of ["", "dana", "dana@", "@example.com", "a b@c.de", 42, null, `${"a".repeat(250)}@x.io`]) {
      expect(() => parseInviteEmail(bad)).toThrow(/valid email/);
    }
  });

  it("only accepts editor or viewer (owner can't be granted)", () => {
    expect(parseMemberRole("editor")).toBe("editor");
    expect(parseMemberRole("viewer")).toBe("viewer");
    expect(() => parseMemberRole("owner")).toThrow();
    expect(() => parseMemberRole("admin")).toThrow();
    expect(() => parseMemberRole(undefined)).toThrow();
  });
});
