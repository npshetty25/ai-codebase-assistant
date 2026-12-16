import { describe, it, expect, vi, afterEach } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { aiService, EmbedPlan, EmbedResponse } from "../src/services/aiService";
import { syncProjectIndex, EmbedSource } from "../src/services/embedService";
import { contentHash } from "../src/utils";
import { ApiError } from "../src/utils";

const FILES = {
  "a.py": "print('a')",
  "b.py": "print('b')",
  "c.py": "print('c')",
};

/** In-memory EmbedSource that records which paths were loaded. */
function source(files: Record<string, string> = FILES) {
  const loads: Array<string[] | undefined> = [];
  const src: EmbedSource = {
    async manifest() {
      return Object.entries(files).map(([path, content]) => ({ path, hash: contentHash(content) }));
    },
    async load(paths) {
      loads.push(paths);
      return Object.entries(files)
        .filter(([path]) => !paths || paths.includes(path))
        .map(([path, content]) => ({ path, content, language: "python", hash: contentHash(content) }));
    },
  };
  return { src, loads };
}

const response = (full: boolean): EmbedResponse => ({
  projectId: "p",
  message: "ok",
  full,
  filesIndexed: 1,
  filesRemoved: 0,
  chunksAdded: 1,
  chunksRemoved: 0,
  totalChunks: 3,
  chunksProcessed: 3,
});

const plan = (over: Partial<EmbedPlan>): EmbedPlan => ({
  full: false,
  reason: null,
  added: [],
  changed: [],
  deleted: [],
  unchanged: 0,
  ...over,
});

const httpError = (status: number) =>
  Object.assign(new Error(`AI service responded ${status}`), { response: { status, data: {} } });

afterEach(() => vi.restoreAllMocks());

describe("contentHash", () => {
  it("is the SHA-256 hex digest of the UTF-8 text (same as the AI service)", () => {
    expect(contentHash("hi")).toBe(
      "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4"
    );
    expect(contentHash("✓")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("syncProjectIndex", () => {
  it("sends only added and changed files, and deleted paths", async () => {
    const planSpy = vi
      .spyOn(aiService, "embedPlan")
      .mockResolvedValue(plan({ added: ["c.py"], changed: ["a.py"], deleted: ["old.py"], unchanged: 1 }));
    const update = vi.spyOn(aiService, "embedUpdate").mockResolvedValue(response(false));
    const embed = vi.spyOn(aiService, "embed");
    const { src, loads } = source();

    const result = await syncProjectIndex("p", src);

    expect(result.full).toBe(false);
    expect(planSpy.mock.calls[0][0].files).toEqual(
      Object.entries(FILES).map(([path, c]) => ({ path, hash: contentHash(c) }))
    );
    expect(loads).toEqual([["c.py", "a.py"]]);
    const sent = update.mock.calls[0][0];
    expect(sent.files.map((f) => f.path).sort()).toEqual(["a.py", "c.py"]);
    expect(sent.files.every((f) => f.hash === contentHash(f.content))).toBe(true);
    expect(sent.deleted).toEqual(["old.py"]);
    expect(embed).not.toHaveBeenCalled();
  });

  it("loads no content when nothing changed", async () => {
    vi.spyOn(aiService, "embedPlan").mockResolvedValue(plan({ unchanged: 3 }));
    const update = vi.spyOn(aiService, "embedUpdate").mockResolvedValue(response(false));
    const { src, loads } = source();

    await syncProjectIndex("p", src);
    expect(loads).toEqual([]);
    expect(update.mock.calls[0][0]).toEqual({ projectId: "p", files: [], deleted: [] });
  });

  it("rebuilds everything when the plan says so", async () => {
    vi.spyOn(aiService, "embedPlan").mockResolvedValue(
      plan({ full: true, reason: "the project isn't indexed yet", added: Object.keys(FILES) })
    );
    const update = vi.spyOn(aiService, "embedUpdate");
    const embed = vi.spyOn(aiService, "embed").mockResolvedValue(response(true));
    const { src, loads } = source();

    expect((await syncProjectIndex("p", src)).full).toBe(true);
    expect(update).not.toHaveBeenCalled();
    expect(loads).toEqual([undefined]);
    expect(embed.mock.calls[0][0].files).toHaveLength(3);
  });

  it("skips the plan when a full rebuild is asked for", async () => {
    const planSpy = vi.spyOn(aiService, "embedPlan");
    const embed = vi.spyOn(aiService, "embed").mockResolvedValue(response(true));

    await syncProjectIndex("p", source().src, { full: true });
    expect(planSpy).not.toHaveBeenCalled();
    expect(embed).toHaveBeenCalledOnce();
  });

  it.each([404, 409])("falls back to a full rebuild when the update fails with %i", async (status) => {
    vi.spyOn(aiService, "embedPlan").mockResolvedValue(plan({ changed: ["a.py"], unchanged: 2 }));
    vi.spyOn(aiService, "embedUpdate").mockRejectedValue(httpError(status));
    const embed = vi.spyOn(aiService, "embed").mockResolvedValue(response(true));

    expect((await syncProjectIndex("p", source().src)).full).toBe(true);
    expect(embed).toHaveBeenCalledOnce();
  });

  it("passes other update errors on", async () => {
    vi.spyOn(aiService, "embedPlan").mockResolvedValue(plan({ changed: ["a.py"] }));
    vi.spyOn(aiService, "embedUpdate").mockRejectedValue(httpError(500));
    const embed = vi.spyOn(aiService, "embed");

    await expect(syncProjectIndex("p", source().src)).rejects.toThrow("responded 500");
    expect(embed).not.toHaveBeenCalled();
  });

  it("refuses projects without files", async () => {
    const planSpy = vi.spyOn(aiService, "embedPlan");
    await expect(syncProjectIndex("p", source({}).src)).rejects.toBeInstanceOf(ApiError);
    expect(planSpy).not.toHaveBeenCalled();
  });
});
