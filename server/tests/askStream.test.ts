import { describe, it, expect, vi, afterEach } from "vitest";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { parseNdjson, aiService, AskStreamEvent } from "../src/services/aiService";
import { streamProjectQuestion } from "../src/services/askService";
import { batchDeltas } from "../src/sockets/batchDeltas";
import type { IProject } from "../src/models";

async function* chunks(...parts: string[]) {
  for (const p of parts) yield Buffer.from(p);
}

async function collect<T>(gen: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of gen) out.push(item);
  return out;
}

async function* events(...items: AskStreamEvent[]) {
  for (const e of items) yield e;
}

const project = {
  _id: "507f1f77bcf86cd799439011",
  name: "Demo",
  metadata: { embeddedAt: new Date() },
} as unknown as IProject;

afterEach(() => vi.restoreAllMocks());

describe("parseNdjson", () => {
  it("parses lines split across chunks and skips blank lines", async () => {
    const parsed = await collect(
      parseNdjson(chunks('{"type":"del', 'ta","text":"a"}\n\n{"type":"done"', ',"answer":"a"}\n'))
    );
    expect(parsed).toEqual([
      { type: "delta", text: "a" },
      { type: "done", answer: "a" },
    ]);
  });

  it("parses a last line without a trailing newline", async () => {
    expect(await collect(parseNdjson(chunks('{"a":1}\n{"b":2}')))).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("keeps multi-byte characters split between chunks intact", async () => {
    const bytes = Buffer.from('{"text":"✓"}\n');
    async function* split() {
      yield bytes.subarray(0, 10);
      yield bytes.subarray(10);
    }
    expect(await collect(parseNdjson(split()))).toEqual([{ text: "✓" }]);
  });
});

describe("streamProjectQuestion", () => {
  it("rejects projects that are not indexed before calling the AI service", async () => {
    const spy = vi.spyOn(aiService, "askStream");
    const unindexed = { ...project, metadata: {} } as unknown as IProject;
    await expect(streamProjectQuestion(unindexed, "hi")).rejects.toMatchObject({ statusCode: 400 });
    expect(spy).not.toHaveBeenCalled();
  });

  it("passes events through and stops after done", async () => {
    vi.spyOn(aiService, "askStream").mockResolvedValue(
      events(
        { type: "sources", sources: [] },
        { type: "delta", text: "Hi" },
        { type: "done", answer: "Hi", model: "m", stop_reason: "end_turn" }
      )
    );
    const out = await collect(await streamProjectQuestion(project, "  hi  "));
    expect(out.map((e) => e.type)).toEqual(["sources", "delta", "done"]);
    expect(vi.mocked(aiService.askStream).mock.calls[0][0].question).toBe("hi");
  });

  it("asks for agent mode only when requested, and relays step events", async () => {
    vi.spyOn(aiService, "askStream")
      .mockResolvedValueOnce(events({ type: "done", answer: "a", model: "m", stop_reason: "end_turn" }))
      .mockResolvedValueOnce(
        events(
          { type: "step", id: "t1", tool: "read_file", label: "Read a.ts", note: "" },
          { type: "step_done", id: "t1", summary: "lines 1–3 of 3", is_error: false },
          { type: "reset" },
          { type: "delta", text: "A" },
          { type: "sources", sources: [] },
          { type: "done", answer: "A", model: "m", stop_reason: "end_turn" }
        )
      );
    await collect(await streamProjectQuestion(project, "hi"));
    const out = await collect(await streamProjectQuestion(project, "hi", [], undefined, { agent: true }));

    const calls = vi.mocked(aiService.askStream).mock.calls;
    expect(calls[0][0]).not.toHaveProperty("agent");
    expect(calls[1][0].agent).toBe(true);
    expect(out.map((e) => e.type)).toEqual(["step", "step_done", "reset", "delta", "sources", "done"]);
  });

  it("turns a connection failure into a readable error before streaming", async () => {
    vi.spyOn(aiService, "askStream").mockRejectedValue(
      Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })
    );
    await expect(streamProjectQuestion(project, "hi")).rejects.toMatchObject({ statusCode: 503 });
  });

  it("ends with an error event if the stream breaks or ends early", async () => {
    async function* broken(): AsyncGenerator<AskStreamEvent> {
      yield { type: "delta", text: "Hel" };
      throw new Error("socket hang up");
    }
    vi.spyOn(aiService, "askStream").mockResolvedValueOnce(broken());
    const out = await collect(await streamProjectQuestion(project, "hi"));
    expect(out.map((e) => e.type)).toEqual(["delta", "error"]);

    vi.spyOn(aiService, "askStream").mockResolvedValueOnce(events({ type: "delta", text: "x" }));
    const early = await collect(await streamProjectQuestion(project, "hi"));
    expect(early.at(-1)).toMatchObject({ type: "error", status: 502 });
  });
});

describe("batchDeltas", () => {
  it("joins pieces sent within the interval and flushes on demand", () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const batch = batchDeltas((t) => sent.push(t), 50);

    batch.push("a");
    batch.push("b");
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(50);
    expect(sent).toEqual(["ab"]);

    batch.push("c");
    batch.flush();
    batch.flush();
    expect(sent).toEqual(["ab", "c"]);
    vi.useRealTimers();
  });
});
