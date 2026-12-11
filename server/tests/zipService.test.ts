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
