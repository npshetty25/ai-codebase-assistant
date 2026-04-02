import path from "path";
import fs from "fs";
import AdmZip from "adm-zip";

// File extensions we consider as source code
const CODE_EXTENSIONS = new Set([
  ".js", ".ts", ".jsx", ".tsx", ".py", ".java", ".c", ".cpp", ".h",
  ".cs", ".go", ".rs", ".rb", ".php", ".swift", ".kt", ".scala",
  ".vue", ".svelte", ".html", ".css", ".scss", ".less", ".sass",
  ".json", ".yaml", ".yml", ".toml", ".xml", ".md", ".txt",
  ".sql", ".sh", ".bash", ".zsh", ".ps1", ".bat", ".cmd",
  ".dockerfile", ".env", ".gitignore", ".editorconfig",
  ".graphql", ".proto", ".r", ".m", ".lua", ".dart", ".ex", ".exs",
]);

// Directories/files to skip during extraction
const SKIP_PATTERNS = [
  "node_modules", "__pycache__", ".git", ".svn", ".hg",
  "dist", "build", ".next", ".nuxt", "vendor",
  ".DS_Store", "Thumbs.db", ".env.local",
];

interface ExtractedFile {
  filename: string;
  path: string;
  content: string;
  language: string;
  sizeBytes: number;
}

/**
 * Detect language from file extension.
 */
function detectLanguage(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const langMap: Record<string, string> = {
    ".js": "javascript", ".jsx": "javascript",
    ".ts": "typescript", ".tsx": "typescript",
    ".py": "python",
    ".java": "java",
    ".c": "c", ".h": "c",
    ".cpp": "cpp",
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
 * Extract a zip file to a target directory, preserving folder structure.
 * Returns an array of extracted file metadata for MongoDB.
 */
export function extractZip(
  zipPath: string,
  extractDir: string
): ExtractedFile[] {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  const extractedFiles: ExtractedFile[] = [];

  // Ensure extraction directory exists
  if (!fs.existsSync(extractDir)) {
    fs.mkdirSync(extractDir, { recursive: true });
  }

  for (const entry of entries) {
    // Skip directories, hidden files, and ignored patterns
    if (entry.isDirectory) continue;
    if (shouldSkip(entry.entryName)) continue;

    const ext = path.extname(entry.name).toLowerCase();

    // Only process code files
    if (!CODE_EXTENSIONS.has(ext) && !entry.name.startsWith(".")) continue;

    // Skip files larger than 1MB (likely not source code)
    if (entry.header.size > 1 * 1024 * 1024) continue;

    // Preserve folder structure in the extraction directory
    const relativePath = entry.entryName;
    const fullPath = path.join(extractDir, relativePath);
    const dir = path.dirname(fullPath);

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Extract file
    const content = entry.getData().toString("utf8");
    fs.writeFileSync(fullPath, content, "utf8");

    extractedFiles.push({
      filename: entry.name,
      path: relativePath,
      content,
      language: detectLanguage(entry.name),
      sizeBytes: entry.header.size,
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
