// Shapes of the data the server sends. Keep in sync with server/src/models
// and ai-service/app/models/schemas.py.

export interface FileEntry {
  filename: string;
  path: string;
  language: string;
  sizeBytes: number;
}

export interface FileWithContent extends FileEntry {
  content: string;
}

export interface LanguageBreakdown {
  language: string;
  file_count: number;
  line_count: number;
  percentage: number;
}

export interface Analysis {
  summary: string;
  languages: Record<string, number>;
  language_breakdown: LanguageBreakdown[];
  total_files: number;
  total_lines: number;
  structure: string[];
  avg_file_size_lines: number;
}

/**
 * The signed-in user's role in a project:
 * viewer: read, search, ask AI, quality check, chat
 * editor: also edit, add files, analyze, index
 * owner:  also delete and manage the team
 */
export type ProjectRole = 'owner' | 'editor' | 'viewer';
export type MemberRole = Exclude<ProjectRole, 'owner'>;

export const canEdit = (role?: ProjectRole) => role === 'owner' || role === 'editor';

/** "today", "tomorrow" or "in 5 days" until an ISO date (for invite expiry). */
export function daysUntil(iso: string): string {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** Files changed after the last embed: search and Ask AI may miss the changes. */
export const isIndexOutdated = (m: { embeddedAt?: string; filesChangedAt?: string }) =>
  Boolean(m.embeddedAt && m.filesChangedAt && new Date(m.filesChangedAt) > new Date(m.embeddedAt));

/** Response data of the "new version" and "sync from GitHub" uploads */
export interface SyncSummary {
  added: number;
  changed: number;
  removed: number;
  unchanged: number;
  /** Up to 50 paths per group */
  paths: { added: string[]; changed: string[]; removed: string[] };
  repoRef?: string;
}

/** Response data of POST /ask/:projectId/embed */
export interface EmbedResult {
  message: string;
  /** True if the whole index was rebuilt, false if only changed files were */
  full: boolean;
  filesIndexed: number;
  filesRemoved: number;
  chunksAdded: number;
  chunksRemoved: number;
  totalChunks: number;
  embeddedAt: string;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
}

/** GET /projects/:id/members */
export interface TeamInfo {
  role: ProjectRole;
  owner: UserSummary | null;
  members: (UserSummary & { role: MemberRole; addedAt: string })[];
  /** Pending invites; only sent to the owner. */
  invites: { id: string; email: string; role: MemberRole; createdAt: string; expiresAt: string }[];
}

/** GET /invites: an invite addressed to the signed-in user. */
export interface MyInvite {
  id: string;
  role: MemberRole;
  createdAt: string;
  expiresAt: string;
  project: { id: string; name: string; description: string };
  invitedBy: string;
}

export interface Project {
  _id: string;
  name: string;
  description: string;
  language: string;
  status: string;
  /** The signed-in user's role in this project. */
  role?: ProjectRole;
  files: FileEntry[];
  metadata: {
    totalFiles: number;
    totalLines: number;
    lastAnalyzed?: string;
    embeddedAt?: string;
    embeddedChunks?: number;
    /** Last time files were added or replaced */
    filesChangedAt?: string;
  };
  analysis?: Analysis;
  /** Architecture overview written by the AI */
  overview?: ProjectOverview;
  uploadedZip?: string;
  /** Set for projects imported from GitHub */
  repoUrl?: string;
  repoRef?: string;
  createdAt: string;
}

export interface SearchResult {
  path: string;
  content: string;
  score: number;
  chunk_index: number;
  start_line: number;
  end_line: number;
  language: string;
}

export interface AskSource {
  path: string;
  start_line: number;
  end_line: number;
  score: number;
}

export interface AskResponse {
  answer: string;
  sources: AskSource[];
  model: string;
}

/**
 * Events of POST /api/ask/:id/question/stream (Server-Sent Events).
 * `done.answer` is final: on a refusal it replaces the streamed text.
 */
export interface ProjectOverview {
  /** Markdown, usually with one ```mermaid diagram */
  content: string;
  model: string;
  generatedAt: string;
}

/** Events of POST /ask/:id/overview/stream */
export type OverviewStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; answer: string; model: string; stop_reason: string | null; generatedAt: string }
  | { type: 'error'; status: number; message: string };

/** True when files changed after the overview was written. */
export function isOverviewOutdated(project: Pick<Project, 'overview' | 'metadata'>): boolean {
  const { overview, metadata } = project;
  if (!overview || !metadata.filesChangedAt) return false;
  return new Date(metadata.filesChangedAt).getTime() > new Date(overview.generatedAt).getTime();
}

export type AskStreamEvent =
  | { type: 'sources'; sources: AskSource[] }
  | { type: 'delta'; text: string }
  // Deep (agent) mode: a tool call, its result, and "drop the text since the last step"
  | { type: 'step'; id: string; tool: string; label: string; note: string }
  | { type: 'step_done'; id: string; summary: string; is_error: boolean }
  | { type: 'reset' }
  | { type: 'done'; answer: string; model: string; stop_reason: string | null }
  | { type: 'error'; status: number; message: string };

export interface CppIssue {
  type: string;
  message: string;
  file: string;
  line: number;
  severity: 'info' | 'warning' | 'error' | string;
  suggestion: string;
}

export interface CppMetric {
  filename: string;
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
  functionCount: number;
  avgFunctionLength: number;
  maxComplexity: number;
}

export interface CppAnalysis {
  issues: CppIssue[];
  metrics: CppMetric[];
  summary: { totalFiles: number; totalIssues: number };
}

export interface ChatSource {
  path: string;
  startLine: number;
  endLine: number;
  score?: number;
}

export interface ChatMessage {
  _id?: string;
  sender: string;
  senderName: string;
  content: string;
  type: 'user' | 'ai' | 'system';
  metadata?: {
    codeSnippet?: string;
    language?: string;
    filePath?: string;
    sources?: ChatSource[];
  };
  createdAt: string;
  /** Set on a finished AI answer that replaces a streamed one. */
  streamId?: string;
}

/** A location in the code to open, e.g. from an AI citation. */
export interface CodeLocation {
  path: string;
  startLine?: number;
  endLine?: number;
}

/** Pull the error message out of an axios error. */
export function errorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || fallback;
}
