import { describe, it, expect, vi } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { diffFiles, summarizeDiff } from "../src/services/projectSync";
import type { ExtractedFile } from "../src/services/zipService";
import { contentHash } from "../src/utils";

const file = (path: string, content: string): ExtractedFile => ({
  filename: path.split("/").pop()!,
  path,
  content,
  language: "python",
  sizeBytes: content.length,
  contentHash: contentHash(content),
});

const stored = (path: string, content: string) => ({ path, hash: contentHash(content) });

describe("diffFiles", () => {
  it("sorts files into added, changed, removed and unchanged", () => {
    const diff = diffFiles(
      [stored("a.py", "a"), stored("b.py", "b"), stored("gone.py", "x")],
      [file("a.py", "a"), file("b.py", "b2"), file("new.py", "n")]
    );
    expect(diff.added.map((f) => f.path)).toEqual(["new.py"]);
    expect(diff.changed.map((f) => f.path)).toEqual(["b.py"]);
    expect(diff.removed).toEqual(["gone.py"]);
    expect(diff.unchanged).toBe(1);
  });

  it("treats everything as added for an empty project", () => {
    const diff = diffFiles([], [file("a.py", "a"), file("b.py", "b")]);
    expect(diff.added).toHaveLength(2);
    expect(diff.removed).toEqual([]);
  });

  it("finds nothing to do for an identical version", () => {
    const diff = diffFiles([stored("a.py", "a")], [file("a.py", "a")]);
    expect(diff).toMatchObject({ added: [], changed: [], removed: [], unchanged: 1 });
  });

  it("treats a moved file as one removed and one added", () => {
    const diff = diffFiles([stored("old/a.py", "a")], [file("new/a.py", "a")]);
    expect(diff.added.map((f) => f.path)).toEqual(["new/a.py"]);
    expect(diff.removed).toEqual(["old/a.py"]);
  });
});

describe("summarizeDiff", () => {
  it("counts everything but lists at most 50 paths per group", () => {
    const incoming = Array.from({ length: 70 }, (_, i) => file(`f${i}.py`, String(i)));
    const summary = summarizeDiff(diffFiles([stored("gone.py", "x")], incoming));
    expect(summary).toMatchObject({ added: 70, changed: 0, removed: 1, unchanged: 0 });
    expect(summary.paths.added).toHaveLength(50);
    expect(summary.paths.removed).toEqual(["gone.py"]);
  });
});
