import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import AdmZip from "adm-zip";
import { extractZip, safeJoin } from "../src/services/zipService";

let tmp: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zip-test-"));
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

function makeZip(entries: Record<string, string>): string {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.addFile(name, Buffer.from(content, "utf8"));
  }
  const zipPath = path.join(tmp, "input.zip");
  zip.writeZip(zipPath);
  return zipPath;
}

describe("safeJoin", () => {
  it("keeps normal paths inside the directory", () => {
    const out = safeJoin("/data/project", "src/index.ts");
    expect(out).toBe(path.resolve("/data/project", "src/index.ts"));
  });

  it.each([
    "../evil.txt",
    "src/../../evil.txt",
    "..\\..\\evil.txt",
    "/etc/passwd",
    "C:/Windows/evil.txt",
  ])("rejects %s", (name) => {
    expect(safeJoin("/data/project", name)).toBeNull();
  });
});

describe("extractZip", () => {
  it("extracts source files and skips ignored folders and secrets", () => {
    const zipPath = makeZip({
      "src/app.ts": "const a = 1;\n",
      "node_modules/lib/index.js": "x",
      ".env": "SECRET=1",
      "image.png": "binary",
    });
    const outDir = path.join(tmp, "out");

    const files = extractZip(zipPath, outDir);

    expect(files.map((f) => f.path)).toEqual(["src/app.ts"]);
    expect(files[0].language).toBe("typescript");
    expect(fs.existsSync(path.join(outDir, "src/app.ts"))).toBe(true);
  });

  it("refuses archives with path traversal entries", () => {
    const zip = new AdmZip();
    zip.addFile("ok.ts", Buffer.from("ok"));
    zip.addFile("placeholder.ts", Buffer.from("pwned"));
    // adm-zip normalizes names in addFile, so set the raw name afterwards
    zip.getEntry("placeholder.ts")!.entryName = "../../escaped.ts";
    const zipPath = path.join(tmp, "evil.zip");
    zip.writeZip(zipPath);

    const outDir = path.join(tmp, "nested", "out");
    expect(() => extractZip(zipPath, outDir)).toThrow(/unsafe path/);
    expect(fs.existsSync(path.join(tmp, "escaped.ts"))).toBe(false);
  });
});

describe("extractZip with duplicate names", () => {
  it("keeps one of several entries that resolve to the same file", () => {
    const zip = new AdmZip();
    zip.addFile("src/a.ts", Buffer.from("first"));
    zip.addFile("src/b.ts", Buffer.from("second"));
    zip.addFile("src/c.ts", Buffer.from("third"));
    // adm-zip normalizes names in addFile, so set the raw names afterwards
    zip.getEntry("src/b.ts")!.entryName = "src/./a.ts";
    zip.getEntry("src/c.ts")!.entryName = "src//a.ts";
    const zipPath = path.join(tmp, "dupes.zip");
    zip.writeZip(zipPath);
    const outDir = path.join(tmp, "out");

    const files = extractZip(zipPath, outDir);

    // One record (the first such entry in the archive), and it matches the file on disk
    expect(files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(["first", "second", "third"]).toContain(files[0].content);
    expect(fs.readFileSync(path.join(outDir, "src/a.ts"), "utf8")).toBe(files[0].content);
  });
});

describe("extractZip and Git LFS", () => {
  it("skips LFS pointer files but keeps real code", () => {
    const pointer =
      "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 12345\n";
    const files = extractZip(makeZip({ "data/model.json": pointer, "src/app.ts": "export const a = 1;\n" }), path.join(tmp, "out"));
    expect(files.map((f) => f.path)).toEqual(["src/app.ts"]);
  });

  it("keeps files that merely mention LFS", () => {
    const doc = "# Notes\nversion https://git-lfs.github.com/spec/v1 is used for assets\n";
    const files = extractZip(makeZip({ "docs/notes.md": "Intro\n" + doc }), path.join(tmp, "out"));
    expect(files).toHaveLength(1);
  });
});
