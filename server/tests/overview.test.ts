import { describe, it, expect, vi, afterEach } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { Types } from "mongoose";
import { Project, ProjectFile, IProject } from "../src/models";
import { aiService, OverviewStreamEvent } from "../src/services/aiService";
import { overviewPriority, pickOverviewFiles, streamProjectOverview } from "../src/services/overviewService";
import { ApiError } from "../src/utils";

afterEach(() => vi.restoreAllMocks());

describe("overviewPriority", () => {
  it("ranks READMEs and manifests above entry points and config", () => {
    const order = [
      "README.md",
      "package.json",
      "server/package.json",
      "docker-compose.yml",
      "src/index.ts",
      "tsconfig.json",
      "src/routes/users.ts",
    ].map(overviewPriority);
    expect([...order].sort((a, b) => b - a)).toEqual(order);
    expect(order.every((s) => s > 0)).toBe(true);
  });

  it("skips lockfiles, minified files, ordinary sources and vendored or test code", () => {
    for (const path of [
      "package-lock.json",
      "yarn.lock",
      "public/app.min.js",
      "src/utils/strings.ts",
      "node_modules/react/index.js",
      "node_modules/react/package.json",
      "tests/fixtures/README.md",
      "src/__tests__/main.ts",
    ]) {
      expect(overviewPriority(path), path).toBe(0);
    }
  });

  it("prefers shallow files", () => {
    expect(overviewPriority("src/main.py")).toBeGreaterThan(overviewPriority("a/b/c/main.py"));
  });
});

describe("pickOverviewFiles", () => {
  it("orders by priority and leaves out irrelevant files", () => {
    const picked = pickOverviewFiles([
      { path: "src/util.ts", content: "x" },
      { path: "src/index.ts", content: "entry" },
      { path: "README.md", content: "# Hi" },
    ]);
    expect(picked.map((f) => f.path)).toEqual(["README.md", "src/index.ts"]);
  });

  it("truncates long files and stays within the total size", () => {
    const big = "y".repeat(20_000);
    const files = Array.from({ length: 30 }, (_, i) => ({ path: `pkg${i}/package.json`, content: big }));
    const picked = pickOverviewFiles(files);
    expect(picked[0].content.endsWith("… (truncated)")).toBe(true);
    const total = picked.reduce((n, f) => n + f.content.length, 0);
    expect(total).toBeLessThanOrEqual(150_000);
    expect(picked.length).toBeLessThan(30);
  });
});

describe("streamProjectOverview", () => {
  const project = { _id: new Types.ObjectId(), name: "Demo", language: "TypeScript" } as unknown as IProject;
  const userId = new Types.ObjectId().toString();

  function mockFiles(files: { path: string; content: string }[]) {
    const query = { select: () => query, sort: () => query, lean: async () => files };
    vi.spyOn(ProjectFile, "find").mockReturnValue(query as never);
  }

  async function* events(list: OverviewStreamEvent[]) {
    for (const e of list) yield e;
  }

  const collect = async <T>(gen: AsyncGenerator<T>) => {
    const out: T[] = [];
    for await (const e of gen) out.push(e);
    return out;
  };

  it("sends the tree and key files, streams, and saves the finished overview", async () => {
    mockFiles([
      { path: "README.md", content: "# Demo" },
      { path: "src/util.ts", content: "x" },
    ]);
    const stream = vi
      .spyOn(aiService, "overviewStream")
      .mockResolvedValue(
        events([
          { type: "delta", text: "## What" },
          { type: "done", answer: "## What it is", model: "openai/gpt-oss-120b", stop_reason: "end_turn" },
        ])
      );
    const save = vi.spyOn(Project, "updateOne").mockResolvedValue({} as never);

    const out = await collect(await streamProjectOverview(project, userId));

    const body = stream.mock.calls[0][0];
    expect(body.tree).toEqual(["README.md", "src/util.ts"]);
    expect(body.files.map((f) => f.path)).toEqual(["README.md"]);
    expect(out.map((e) => e.type)).toEqual(["delta", "done"]);
    const done = out[1] as { generatedAt: string };
    expect(Date.parse(done.generatedAt)).not.toBeNaN();
    const [, update] = save.mock.calls[0] as [unknown, { $set: { overview: { content: string } } }];
    expect(update.$set.overview.content).toBe("## What it is");
  });

  it("doesn't save a refusal", async () => {
    mockFiles([{ path: "README.md", content: "# Demo" }]);
    vi.spyOn(aiService, "overviewStream").mockResolvedValue(
      events([{ type: "done", answer: "I can't help with that request.", model: "m", stop_reason: "refusal" }])
    );
    const save = vi.spyOn(Project, "updateOne").mockResolvedValue({} as never);
    await collect(await streamProjectOverview(project, userId));
    expect(save).not.toHaveBeenCalled();
  });

  it("turns an early end into an error event and saves nothing", async () => {
    mockFiles([{ path: "README.md", content: "# Demo" }]);
    vi.spyOn(aiService, "overviewStream").mockResolvedValue(events([{ type: "delta", text: "par" }]));
    const save = vi.spyOn(Project, "updateOne").mockResolvedValue({} as never);
    const out = await collect(await streamProjectOverview(project, userId));
    expect(out.at(-1)).toMatchObject({ type: "error", status: 502 });
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects projects without files before calling the AI service", async () => {
    mockFiles([]);
    const stream = vi.spyOn(aiService, "overviewStream");
    await expect(streamProjectOverview(project, userId)).rejects.toBeInstanceOf(ApiError);
    expect(stream).not.toHaveBeenCalled();
  });

  it("maps an unreachable AI service to an ApiError", async () => {
    mockFiles([{ path: "README.md", content: "# Demo" }]);
    vi.spyOn(aiService, "overviewStream").mockRejectedValue(Object.assign(new Error("down"), { code: "ECONNREFUSED" }));
    await expect(streamProjectOverview(project, userId)).rejects.toMatchObject({ statusCode: 503 });
  });
});
