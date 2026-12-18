import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { ProjectFile } from "../src/models";
import { cppAnalyzerService } from "../src/services/cppAnalyzerService";

const STORED = [
  { path: "src/main.cpp", content: "int main() { return 0; }" },
  { path: "include/util.h", content: "#pragma once" },
  { path: "../escape.cpp", content: "bad" },
];

function mockFiles(files = STORED) {
  vi.spyOn(ProjectFile, "find").mockReturnValue({
    select: () => ({
      lean: () => ({
        cursor: () =>
          (async function* () {
            yield* files;
          })(),
      }),
    }),
  } as never);
}

const EMPTY = { issues: [], metrics: [], summary: { totalFiles: 0, totalIssues: 0 } };

afterEach(() => vi.restoreAllMocks());

describe("analyzeProject", () => {
  it("analyzes the stored files from a temporary folder, then removes it", async () => {
    mockFiles();
    let seenDir = "";
    let written: Record<string, string> = {};
    vi.spyOn(cppAnalyzerService, "analyzeDirectory").mockImplementation(async (dir: string) => {
      seenDir = dir;
      written = {
        "src/main.cpp": fs.readFileSync(path.join(dir, "src/main.cpp"), "utf8"),
        "include/util.h": fs.readFileSync(path.join(dir, "include/util.h"), "utf8"),
      };
      // The unsafe path was skipped, not written outside the folder
      expect(fs.existsSync(path.join(dir, "..", "escape.cpp"))).toBe(false);
      return EMPTY;
    });

    const result = await cppAnalyzerService.analyzeProject("p1");

    expect(result).toEqual(EMPTY);
    expect(written).toEqual({ "src/main.cpp": STORED[0].content, "include/util.h": STORED[1].content });
    expect(fs.existsSync(seenDir)).toBe(false);
  });

  it("removes the folder when the analysis fails", async () => {
    mockFiles();
    let seenDir = "";
    vi.spyOn(cppAnalyzerService, "analyzeDirectory").mockImplementation(async (dir: string) => {
      seenDir = dir;
      throw new Error("boom");
    });

    await expect(cppAnalyzerService.analyzeProject("p1")).rejects.toThrow("boom");
    expect(seenDir).not.toBe("");
    expect(fs.existsSync(seenDir)).toBe(false);
  });
});
