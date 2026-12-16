import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import AdmZip from "adm-zip";

// config/env.ts requires these at import time (CI has no .env file)
vi.hoisted(() => {
  process.env.MONGO_URI ??= "mongodb://localhost:27017/test";
  process.env.JWT_SECRET ??= "test-secret";
});

import { env } from "../src/config";
import {
  parseGitHubUrl,
  validateRef,
  fetchRepoInfo,
  downloadRepoZip,
} from "../src/services/githubService";
import { commonRootFolder, extractZip } from "../src/services/zipService";
import { primaryLanguage } from "../src/services/projectImport";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gh-test-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function githubStyleZip(): Buffer {
  const zip = new AdmZip();
  zip.addFile("octo-demo-1a2b3c/", Buffer.alloc(0));
  zip.addFile("octo-demo-1a2b3c/src/index.ts", Buffer.from("export const x = 1;\n"));
  zip.addFile("octo-demo-1a2b3c/README.md", Buffer.from("# Demo\n"));
  zip.addFile("octo-demo-1a2b3c/.env", Buffer.from("SECRET=1"));
  return zip.toBuffer();
}

describe("parseGitHubUrl", () => {
  it.each([
    ["https://github.com/octo/demo", { owner: "octo", repo: "demo", ref: undefined }],
    ["https://github.com/octo/demo/", { owner: "octo", repo: "demo", ref: undefined }],
    ["github.com/octo/demo.git", { owner: "octo", repo: "demo", ref: undefined }],
    ["http://www.github.com/octo/demo", { owner: "octo", repo: "demo", ref: undefined }],
    ["octo/demo", { owner: "octo", repo: "demo", ref: undefined }],
    ["https://github.com/octo/demo/tree/feature/x-1", { owner: "octo", repo: "demo", ref: "feature/x-1" }],
    ["https://github.com/octo/my.repo_name-2?tab=readme", { owner: "octo", repo: "my.repo_name-2", ref: undefined }],
  ])("accepts %s", (input, expected) => {
    expect(parseGitHubUrl(input)).toEqual(expected);
  });

  it.each([
    "",
    "not a url",
    "https://gitlab.com/octo/demo",
    "https://github.com.evil.com/octo/demo",
    "https://user:pass@github.com/octo/demo",
    "https://github.com:8443/octo/demo",
    "https://github.com/octo",
    "https://github.com/octo/demo/blob/main/x.ts",
    "https://github.com/octo/../demo",
    "https://github.com/-octo/demo",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://github.com/octo/demo/tree/..%2F..%2Fx",
  ])("rejects %s", (input) => {
    expect(() => parseGitHubUrl(input)).toThrow();
  });
});

describe("validateRef", () => {
  it("allows normal branch and tag names", () => {
    expect(validateRef("main")).toBe("main");
    expect(validateRef(" release/v1.2.3 ")).toBe("release/v1.2.3");
  });
  it.each(["", "..", "a/../b", "/abs", "trailing/", "-flag", "has space", "semi;colon", "a?b"])("rejects %j", (ref) => {
    expect(() => validateRef(ref)).toThrow();
  });
});

describe("zip root folder stripping", () => {
  it("finds a single wrapping folder only when every entry is inside it", () => {
    expect(commonRootFolder(["r-1/", "r-1/a.ts", "r-1/b/c.ts"])).toBe("r-1/");
    expect(commonRootFolder(["r-1/a.ts", "other.ts"])).toBeNull();
    expect(commonRootFolder(["/etc/passwd"])).toBeNull();
    expect(commonRootFolder([])).toBeNull();
  });

  it("extracts GitHub archives without the wrapping folder and still skips .env", () => {
    const zipPath = path.join(tmp, "gh.zip");
    fs.writeFileSync(zipPath, githubStyleZip());
    const files = extractZip(zipPath, path.join(tmp, "out"), { stripRootFolder: true });
    expect(files.map((f) => f.path).sort()).toEqual(["README.md", "src/index.ts"]);
    expect(fs.existsSync(path.join(tmp, "out", "src", "index.ts"))).toBe(true);
  });

  it("keeps paths unchanged for normal uploads", () => {
    const zipPath = path.join(tmp, "gh2.zip");
    fs.writeFileSync(zipPath, githubStyleZip());
    const files = extractZip(zipPath, path.join(tmp, "out2"));
    expect(files.map((f) => f.path)).toContain("octo-demo-1a2b3c/src/index.ts");
  });
});

describe("primaryLanguage", () => {
  it("ignores docs and config", () => {
    expect(primaryLanguage([{ language: "markdown" }, { language: "json" }, { language: "python" }])).toBe("python");
    expect(primaryLanguage([{ language: "markdown" }])).toBe("plaintext");
  });
});

// ─── Against a local fake GitHub ─────────────────────────────
describe("GitHub API client", () => {
  let server: http.Server;
  let base = "";
  const originalApi = env.GITHUB_API_URL;
  const zipBytes = githubStyleZip();

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? "";
      const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(JSON.stringify(body));
      };
      if (url === "/repos/octo/demo")
        return json(200, { name: "demo", full_name: "octo/demo", default_branch: "trunk", private: false, owner: { login: "octo" }, description: "A demo" });
      if (url === "/repos/octo/secret") return json(200, { name: "secret", full_name: "octo/secret", private: true });
      if (url === "/repos/octo/limited") return json(403, { message: "rate limit" }, { "x-ratelimit-remaining": "0" });
      if (url === "/repos/octo/demo/zipball/trunk") {
        res.writeHead(302, { Location: `${base}/download/trunk.zip` });
        return res.end();
      }
      if (url === "/repos/octo/demo/zipball/evil") {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
        return res.end();
      }
      if (url === "/repos/octo/demo/zipball/huge") {
        res.writeHead(200, { "Content-Type": "application/zip" });
        return res.end(Buffer.alloc(5000));
      }
      if (url === "/download/trunk.zip") {
        res.writeHead(200, { "Content-Type": "application/zip" });
        return res.end(zipBytes);
      }
      json(404, { message: "Not Found" });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const { port } = server.address() as { port: number };
    base = `http://127.0.0.1:${port}`;
    env.GITHUB_API_URL = base;
  });

  afterAll(async () => {
    env.GITHUB_API_URL = originalApi;
    await new Promise((r) => server.close(r));
  });

  it("reads the default branch and canonical URL", async () => {
    const info = await fetchRepoInfo("octo", "demo");
    expect(info).toMatchObject({ defaultBranch: "trunk", fullName: "octo/demo", htmlUrl: "https://github.com/octo/demo", description: "A demo" });
  });

  it("refuses private repositories and reports missing ones", async () => {
    await expect(fetchRepoInfo("octo", "secret")).rejects.toMatchObject({ statusCode: 400 });
    await expect(fetchRepoInfo("octo", "missing")).rejects.toMatchObject({ statusCode: 404 });
  });

  it("explains GitHub rate limits", async () => {
    await expect(fetchRepoInfo("octo", "limited")).rejects.toMatchObject({ statusCode: 429 });
  });

  it("follows the download redirect and saves the archive", async () => {
    const dest = path.join(tmp, "download.zip");
    const bytes = await downloadRepoZip("octo", "demo", "trunk", dest);
    expect(bytes).toBe(zipBytes.length);
    expect(fs.readFileSync(dest).equals(zipBytes)).toBe(true);
  });

  it("refuses redirects to other hosts", async () => {
    const dest = path.join(tmp, "evil.zip");
    await expect(downloadRepoZip("octo", "demo", "evil", dest)).rejects.toMatchObject({ statusCode: 502 });
    expect(fs.existsSync(dest)).toBe(false);
  });

  it("stops downloads over the size limit and removes the partial file", async () => {
    const dest = path.join(tmp, "huge.zip");
    await expect(downloadRepoZip("octo", "demo", "huge", dest, 1000)).rejects.toMatchObject({ statusCode: 400 });
    expect(fs.existsSync(dest)).toBe(false);
  });

  it("reports unknown branches", async () => {
    await expect(downloadRepoZip("octo", "demo", "nope", path.join(tmp, "nope.zip"))).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
