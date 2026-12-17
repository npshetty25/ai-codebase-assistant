import { IProject, Project, ProjectFile } from "../models";
import { ApiError } from "../utils";
import { aiService, describeAIError, OverviewStreamEvent } from "./aiService";
import { endWithDoneOrError } from "./askService";

const MAX_FILES = 40;
const MAX_FILE_CHARS = 8000;
const MAX_TOTAL_CHARS = 150_000;

const MANIFESTS = new Set([
  "package.json",
  "requirements.txt",
  "pyproject.toml",
  "setup.py",
  "setup.cfg",
  "pipfile",
  "go.mod",
  "cargo.toml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "gemfile",
  "composer.json",
  "cmakelists.txt",
  "mix.exs",
  "pubspec.yaml",
]);
const LOCKFILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "poetry.lock",
  "cargo.lock",
  "gemfile.lock",
  "composer.lock",
  "go.sum",
  "pipfile.lock",
]);
const DEPLOYMENT = /^(dockerfile|docker-compose\.ya?ml|compose\.ya?ml|procfile|makefile|vercel\.json|netlify\.toml|fly\.toml)$/;
const ENTRY_POINT = /^(main|index|app|server|cli|__main__|manage|program|wsgi|asgi)\.[a-z]+$/;
const CONFIG = /^(tsconfig\.json|vite\.config\.[jt]s|next\.config\.[jm]?[jt]s|webpack\.config\.[jt]s|\.env\.example|settings\.py|config\.[a-z]+)$/;
const SKIPPED_DIRS = /(^|\/)(node_modules|vendor|dist|build|\.venv|venv|__pycache__|\.git|coverage|fixtures?|tests?|__tests__|examples?)\//i;

/**
 * How much a file tells about the project's architecture (0 = skip it).
 * READMEs and manifests first, then deployment files, entry points and config.
 */
export function overviewPriority(path: string): number {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const depth = path.split("/").length - 1;
  if (LOCKFILES.has(name) || name.endsWith(".min.js") || name.endsWith(".map")) return 0;
  const testOrVendored = SKIPPED_DIRS.test(path);

  let score = 0;
  if (/^readme(\.[a-z]+)?$/.test(name)) score = depth === 0 ? 100 : 55;
  else if (MANIFESTS.has(name) || name.endsWith(".csproj")) score = depth === 0 ? 90 : 70;
  else if (DEPLOYMENT.test(name)) score = 65;
  else if (/^\.github\/workflows\/.+\.ya?ml$/.test(path)) score = 35;
  else if (ENTRY_POINT.test(name)) score = 50;
  else if (CONFIG.test(name)) score = 40;
  else if (/(^|\/)(routes?|api|controllers?|models?|schemas?)\//.test(path)) score = 20;
  if (!score || (testOrVendored && score < 90)) return 0;
  return score - Math.min(depth, 6) * 3;
}

/** Pick the files to send for an overview, best first, within size limits. */
export function pickOverviewFiles(files: { path: string; content: string }[]) {
  const ranked = files
    .map((f) => ({ ...f, score: overviewPriority(f.path) }))
    .filter((f) => f.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path));

  const picked: { path: string; content: string }[] = [];
  let total = 0;
  for (const f of ranked) {
    if (picked.length >= MAX_FILES) break;
    const content =
      f.content.length > MAX_FILE_CHARS ? `${f.content.slice(0, MAX_FILE_CHARS)}\n… (truncated)` : f.content;
    if (total + content.length > MAX_TOTAL_CHARS) continue;
    total += content.length;
    picked.push({ path: f.path, content });
  }
  return picked;
}

export type OverviewEvent =
  | Exclude<OverviewStreamEvent, { type: "done" }>
  | { type: "done"; answer: string; model: string; stop_reason: string | null; generatedAt: string };

/**
 * Have Claude write the project's architecture overview, streamed.
 * When it finishes, the overview is saved on the project so everyone with
 * access sees it without generating it again.
 *
 * Throws ApiError before anything is streamed (no files, AI service down);
 * later failures arrive as a final `error` event.
 */
export async function streamProjectOverview(
  project: IProject,
  userId: string,
  signal?: AbortSignal
): Promise<AsyncGenerator<OverviewEvent>> {
  const files = await ProjectFile.find({ project: project._id })
    .select("path content -_id")
    .sort({ path: 1 })
    .lean();
  if (files.length === 0) throw ApiError.badRequest("Project has no files.");

  let upstream: AsyncGenerator<OverviewStreamEvent>;
  try {
    upstream = await aiService.overviewStream(
      {
        projectName: project.name,
        language: project.language ?? "",
        tree: files.map((f) => f.path),
        files: pickOverviewFiles(files),
      },
      signal
    );
  } catch (error) {
    const { status, message } = describeAIError(error);
    throw new ApiError(status, message, status < 500);
  }

  const events = endWithDoneOrError(upstream, signal, "The AI service stopped before finishing the overview.");
  return (async function* (): AsyncGenerator<OverviewEvent> {
    for await (const event of events) {
      if (event.type !== "done") {
        yield event;
        continue;
      }
      const generatedAt = new Date();
      // A refusal or empty answer isn't worth keeping
      if (event.stop_reason !== "refusal") {
        await Project.updateOne(
          { _id: project._id },
          { $set: { overview: { content: event.answer, model: event.model, generatedAt, generatedBy: userId } } }
        );
      }
      yield { ...event, generatedAt: generatedAt.toISOString() };
    }
  })();
}
