import fs from "fs";
import axios, { AxiosResponse } from "axios";
import type { Readable } from "stream";
import { env } from "../config";
import { ApiError } from "../utils";

/**
 * Import public GitHub repositories as zip archives.
 *
 * Only two kinds of request are ever made: the GitHub API for the repo's
 * metadata and its zipball, and the redirect GitHub gives for the zipball,
 * which is followed only to GitHub's own download host. Owner, repo and ref
 * are validated first, so a user can't point the server at arbitrary URLs.
 */

export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024; // same as zip uploads

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9._\/-]{1,200}$/;

// Hosts the zipball redirect may point to
const DOWNLOAD_HOSTS = new Set(["codeload.github.com"]);

export interface GitHubRepoRef {
  owner: string;
  repo: string;
  /** Branch, tag or commit from a /tree/<ref> URL, if any */
  ref?: string;
}

export interface GitHubRepoInfo {
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  defaultBranch: string;
  htmlUrl: string;
}

/** Check a branch, tag or commit name. */
export function validateRef(ref: string): string {
  const r = ref.trim();
  if (!REF_RE.test(r) || r.includes("..") || r.startsWith("/") || r.endsWith("/") || r.startsWith("-")) {
    throw ApiError.badRequest("That branch or tag name isn't valid.");
  }
  return r;
}

/**
 * Parse a GitHub repository link. Accepts forms such as
 * https://github.com/owner/repo, github.com/owner/repo.git,
 * https://github.com/owner/repo/tree/branch-name and owner/repo.
 */
export function parseGitHubUrl(input: unknown): GitHubRepoRef {
  const invalid = () =>
    ApiError.badRequest("Enter a GitHub repository link like https://github.com/owner/repo.");
  if (typeof input !== "string" || !input.trim() || input.length > 500) throw invalid();

  let text = input.trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(text)) text = `github.com/${text}`; // owner/repo shorthand
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalid();
  }
  if (!["https:", "http:"].includes(url.protocol)) throw invalid();
  if (!["github.com", "www.github.com"].includes(url.hostname.toLowerCase())) {
    throw ApiError.badRequest("Only github.com repositories can be imported.");
  }
  if (url.username || url.password || url.port) throw invalid();

  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length < 2) throw invalid();
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo) || repo === "." || repo === "..") throw invalid();

  let ref: string | undefined;
  if (parts.length > 2) {
    if (parts[2] !== "tree" || parts.length < 4) throw invalid();
    ref = validateRef(parts.slice(3).join("/"));
  }
  return { owner, repo, ref };
}

function headers() {
  return {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ai-codebase-assistant",
    ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
  };
}

const apiBase = () => env.GITHUB_API_URL.replace(/\/$/, "");

/** Turn an unexpected GitHub response into a readable error. */
function githubError(res: AxiosResponse): ApiError {
  const remaining = res.headers?.["x-ratelimit-remaining"];
  if (res.status === 429 || (res.status === 403 && remaining === "0")) {
    return new ApiError(
      429,
      "GitHub's rate limit for this server was reached. Try again later, or set GITHUB_TOKEN on the server."
    );
  }
  return new ApiError(502, `GitHub responded with an error (${res.status}). Please try again.`);
}

function networkError(error: unknown): ApiError {
  const e = error as { code?: string; message?: string };
  if (e?.code === "ECONNABORTED" || /timeout/i.test(e?.message ?? "")) {
    return new ApiError(504, "GitHub took too long to respond. Please try again.");
  }
  return new ApiError(502, "Could not reach GitHub. Please try again.");
}

/** Look up a public repository. */
export async function fetchRepoInfo(owner: string, repo: string): Promise<GitHubRepoInfo> {
  let res: AxiosResponse;
  try {
    res = await axios.get(`${apiBase()}/repos/${owner}/${repo}`, {
      headers: headers(),
      timeout: 15000,
      maxRedirects: 0,
      validateStatus: () => true,
    });
  } catch (error) {
    throw networkError(error);
  }

  if (res.status === 404 || res.status === 301) {
    throw ApiError.notFound("Repository not found. Check the link, and note that only public repositories can be imported.");
  }
  if (res.status !== 200) throw githubError(res);
  if (res.data?.private) {
    throw ApiError.badRequest("Only public repositories can be imported.");
  }

  return {
    owner: res.data.owner?.login ?? owner,
    repo: res.data.name ?? repo,
    fullName: res.data.full_name ?? `${owner}/${repo}`,
    description: typeof res.data.description === "string" ? res.data.description : "",
    defaultBranch: res.data.default_branch || "main",
    htmlUrl: `https://github.com/${res.data.full_name ?? `${owner}/${repo}`}`,
  };
}

/** Write a response stream to disk, stopping once it passes maxBytes. */
async function saveWithLimit(stream: Readable, destPath: string, maxBytes: number): Promise<number> {
  const out = fs.createWriteStream(destPath);
  let bytes = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      stream.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          stream.destroy();
          reject(ApiError.badRequest(`The repository archive is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`));
        }
      });
      stream.on("error", reject);
      out.on("error", reject);
      out.on("finish", resolve);
      stream.pipe(out);
    });
  } catch (error) {
    out.destroy();
    fs.rmSync(destPath, { force: true });
    throw error;
  }
  return bytes;
}

/**
 * Download the repository at `ref` as a zip archive to destPath.
 * Returns the archive size in bytes.
 */
export async function downloadRepoZip(
  owner: string,
  repo: string,
  ref: string,
  destPath: string,
  maxBytes = MAX_ARCHIVE_BYTES
): Promise<number> {
  const get = (url: string) =>
    axios.get(url, {
      headers: headers(),
      responseType: "stream",
      timeout: 120000,
      maxRedirects: 0,
      validateStatus: () => true,
    });

  let res: AxiosResponse;
  try {
    res = await get(`${apiBase()}/repos/${owner}/${repo}/zipball/${validateRef(ref)}`);

    // GitHub answers with a redirect to its download host
    if (res.status >= 300 && res.status < 400) {
      res.data.destroy?.();
      const location = res.headers.location;
      const target = location ? new URL(location, apiBase()) : null;
      const allowed =
        target &&
        ((target.protocol === "https:" && DOWNLOAD_HOSTS.has(target.hostname)) ||
          target.origin === new URL(apiBase()).origin);
      if (!allowed) throw new ApiError(502, "GitHub sent an unexpected download location.");
      res = await get(target!.toString());
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw networkError(error);
  }

  if (res.status === 404) {
    res.data.destroy?.();
    throw ApiError.notFound(`Branch, tag or commit "${ref}" was not found in ${owner}/${repo}.`);
  }
  if (res.status !== 200) {
    res.data.destroy?.();
    throw githubError(res);
  }

  const declared = Number(res.headers["content-length"]);
  if (declared && declared > maxBytes) {
    res.data.destroy?.();
    throw ApiError.badRequest(`The repository archive is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }

  try {
    return await saveWithLimit(res.data, destPath, maxBytes);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw networkError(error);
  }
}
