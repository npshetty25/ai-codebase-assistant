import path from "path";
import fs from "fs";
import AdmZip from "adm-zip";
import type { ProjectFileInput } from "../models";
import { contentHash } from "../utils/hash";

// File extensions we consider as source code
const CODE_EXTENSIONS = new Set([
  ".js", ".ts", ".jsx", ".tsx", ".py", ".java", ".c", ".cpp", ".cc", ".hpp", ".h",
  ".cs", ".go", ".rs", ".rb", ".php", ".swift", ".kt", ".scala",
  ".vue", ".svelte", ".html", ".css", ".scss", ".less", ".sass",
  ".json", ".yaml", ".yml", ".toml", ".xml", ".md", ".txt",
  ".sql", ".sh", ".bash", ".zsh", ".ps1", ".bat", ".cmd",
  ".dockerfile", ".gitignore", ".editorconfig",
  ".graphql", ".proto", ".r", ".m", ".lua", ".dart", ".ex", ".exs",
]);

// Directories/files to skip during extraction
const SKIP_PATTERNS = [
  "node_modules", "__pycache__", ".git", ".svn", ".hg",
  "dist", "build", ".next", ".nuxt", "vendor", "venv", ".venv",
  ".DS_Store", "Thumbs.db",
];

// Never import secrets files, even if they look like text
const SECRET_FILE = /^\.env(\..*)?$/i;

// Git LFS keeps large files outside the repo; archives contain small text
// "pointer" files instead of the real content, which are useless to index.
const LFS_POINTER = "version https://git-lfs.github.com/spec/";
const isLfsPointer = (data: Buffer) =>
  data.length < 1024 && data.subarray(0, LFS_POINTER.length).toString("utf8") === LFS_POINTER;

const MAX_FILE_BYTES = 1 * 1024 * 1024; // skip single files over 1 MB
const MAX_TOTAL_BYTES = 200 * 1024 * 1024; // refuse archives that expand past 200 MB
const MAX_FILES = 5000;

export type ExtractedFile = ProjectFileInput;

/**
 * Detect language from file extension.
 */
export function detectLanguage(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const langMap: Record<string, string> = {
    ".js": "javascript", ".jsx": "javascript",
    ".ts": "typescript", ".tsx": "typescript",
    ".py": "python",
    ".java": "java",
    ".c": "c", ".h": "c",
    ".cpp": "cpp", ".cc": "cpp", ".hpp": "cpp",
    ".cs": "csharp",
    ".go": "go",
    ".rs": "rust",
    ".rb": "ruby",
    ".php": "php",
    ".swift": "swift",
    ".kt": "kotlin",
    ".scala": "scala",
    ".vue": "vue",
    ".svelte": "svelte",
    ".html": "html",
    ".css": "css",
    ".scss": "scss",
    ".json": "json",
    ".yaml": "yaml", ".yml": "yaml",
    ".md": "markdown",
    ".sql": "sql",
    ".sh": "shell", ".bash": "shell",
    ".dart": "dart",
    ".graphql": "graphql",
  };
  return langMap[ext] || "plaintext";
}

/**
 * Check if a path should be skipped.
 */
function shouldSkip(filePath: string): boolean {
  const parts = filePath.split(/[/\\]/);
  return parts.some((part) => SKIP_PATTERNS.includes(part));
}

/**
 * Resolve an archive entry name inside extractDir.
 * Returns null for entries that would escape the directory ("Zip Slip":
 * names like "../../etc/passwd", absolute paths or drive letters).
 */
export function safeJoin(extractDir: string, entryName: string): string | null {
  const root = path.resolve(extractDir);
  const normalized = entryName.replace(/\\/g, "/");

  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }

  const fullPath = path.resolve(root, normalized);
  if (fullPath !== root && !fullPath.startsWith(root + path.sep)) {
    return null;
  }
  return fullPath;
}

/**
 * The single top-level folder every entry is inside (e.g. GitHub's
 * "owner-repo-1a2b3c/"), or null if entries don't share one.
 */
export function commonRootFolder(entryNames: string[]): string | null {
  const names = entryNames.map((n) => n.replace(/\\/g, "/")).filter(Boolean);
  if (names.length === 0) return null;
  const first = names[0].split("/")[0];
  if (!first) return null;
  const prefix = `${first}/`;
  return names.every((n) => n.startsWith(prefix) || n === first) ? prefix : null;
}

/**
 * Extract a zip file to a target directory, preserving folder structure.
 * Returns the extracted file records to store in MongoDB.
 *
 * With stripRootFolder, a single top-level folder wrapping everything is
 * removed from paths (GitHub archives put the whole repo inside one).
 */
export function extractZip(
  zipPath: string,
  extractDir: string,
  options: { stripRootFolder?: boolean } = {}
): ExtractedFile[] {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  const extractedFiles: ExtractedFile[] = [];
  // Files already written: names like "a.ts" and "./a.ts", or two entries
  // with the same name, resolve to one file. The first one wins.
  const written = new Set<string>();
  let totalBytes = 0;

  const root = options.stripRootFolder
    ? commonRootFolder(entries.map((e) => e.entryName))
    : null;

  if (!fs.existsSync(extractDir)) {
    fs.mkdirSync(extractDir, { recursive: true });
  }

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const normalized = entry.entryName.replace(/\\/g, "/");
    const entryPath = root && normalized.startsWith(root) ? normalized.slice(root.length) : normalized;
    if (!entryPath) continue;
    if (shouldSkip(entryPath)) continue;
    if (SECRET_FILE.test(entry.name)) continue;

    const ext = path.extname(entry.name).toLowerCase();
    if (!CODE_EXTENSIONS.has(ext) && !entry.name.startsWith(".")) continue;

    // header.size is the declared uncompressed size
    if (entry.header.size > MAX_FILE_BYTES) continue;

    const fullPath = safeJoin(extractDir, entryPath);
    if (!fullPath) {
      throw new Error(`Archive contains an unsafe path: ${entry.entryName}`);
    }
    if (written.has(fullPath)) continue;

    const data = entry.getData();
    // Check the real size too: the header can lie
    if (data.length > MAX_FILE_BYTES) continue;
    if (isLfsPointer(data)) continue;

    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new Error("Archive is too large once extracted (limit 200 MB).");
    }
    if (extractedFiles.length >= MAX_FILES) {
      throw new Error(`Archive has too many source files (limit ${MAX_FILES}).`);
    }

    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const content = data.toString("utf8");
    fs.writeFileSync(fullPath, content, "utf8");
    written.add(fullPath);

    extractedFiles.push({
      filename: entry.name,
      // Normalized ("src/./a.ts" → "src/a.ts")
      path: path.relative(path.resolve(extractDir), fullPath).split(path.sep).join("/"),
      content,
      language: detectLanguage(entry.name),
      sizeBytes: data.length,
      contentHash: contentHash(content),
    });
  }

  return extractedFiles;
}

/**
 * Clean up extracted files on disk.
 */
export function cleanupExtraction(dirPath: string): void {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}
