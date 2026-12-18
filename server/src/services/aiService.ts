import axios, { AxiosInstance } from "axios";
import { env } from "../config";

// These types mirror the Python service's pydantic models
// (ai-service/app/models/schemas.py). Response fields are snake_case there.

export interface AIFile {
  filename?: string;
  path: string;
  content: string;
  language: string;
  /** SHA-256 of content (embedding only) */
  hash?: string;
}

export interface LanguageBreakdown {
  language: string;
  file_count: number;
  line_count: number;
  percentage: number;
}

export interface AnalyzeResponse {
  summary: string;
  languages: Record<string, number>;
  language_breakdown: LanguageBreakdown[];
  total_files: number;
  total_lines: number;
  structure: string[];
  avg_file_size_lines: number;
}

export interface EmbedResponse {
  projectId: string;
  message: string;
  /** True if the whole index was rebuilt */
  full: boolean;
  filesIndexed: number;
  filesRemoved: number;
  chunksAdded: number;
  chunksRemoved: number;
  totalChunks: number;
  chunksProcessed: number;
}

export interface ManifestEntry {
  path: string;
  hash: string;
}

/** What changed since the index was built. full = no usable index. */
export interface EmbedPlan {
  full: boolean;
  reason: string | null;
  added: string[];
  changed: string[];
  deleted: string[];
  unchanged: number;
}

export interface QueryResult {
  path: string;
  content: string;
  score: number;
  chunk_index: number;
  start_line: number;
  end_line: number;
  language: string;
}

export interface AskHistoryTurn {
  role: "user" | "assistant";
  content: string;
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
 * Events of POST /ask/stream (newline-delimited JSON).
 * `done.answer` is final: on a refusal it replaces the streamed text.
 */
export type AskStreamEvent =
  | { type: "sources"; sources: AskSource[] }
  | { type: "delta"; text: string }
  // Agent mode only: a tool call (note = text written before it), its result,
  // and "drop the text streamed since the last step" (a turn is being retried)
  | { type: "step"; id: string; tool: string; label: string; note: string }
  | { type: "step_done"; id: string; summary: string; is_error: boolean }
  | { type: "reset" }
  | { type: "done"; answer: string; model: string; stop_reason: string | null }
  | { type: "error"; status: number; message: string };

/** Events of POST /overview/stream (newline-delimited JSON). */
export type OverviewStreamEvent = Exclude<AskStreamEvent, { type: "sources" }>;

export interface OverviewRequestBody {
  projectName: string;
  language: string;
  /** Every file path of the project */
  tree: string[];
  /** The files the AI should read (README, manifests, entry points…) */
  files: { path: string; content: string }[];
}

export interface AskRequestBody {
  projectId: string;
  projectName: string;
  question: string;
  history?: AskHistoryTurn[];
  topK?: number;
  /** Let the AI research with tools over several steps (streaming only) */
  agent?: boolean;
}

/**
 * Split a byte stream of newline-delimited JSON into parsed objects.
 * Lines may arrive split across chunks; blank lines are ignored.
 */
export async function* parseNdjson<T = unknown>(
  chunks: AsyncIterable<Buffer | string>
): AsyncGenerator<T> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line) as T;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield JSON.parse(buffer) as T;
}

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<string> {
  let text = "";
  for await (const chunk of stream) text += chunk.toString();
  return text;
}

/**
 * Wrapper around the Python FastAPI AI service.
 * This is the bridge between Node.js and the AI engine.
 */
export class AIServiceClient {
  private http: AxiosInstance;

  constructor() {
    this.http = axios.create({
      baseURL: env.AI_SERVICE_URL,
      // Shared secret checked by the AI service when AI_SERVICE_TOKEN is set
      headers: env.AI_SERVICE_TOKEN ? { "X-Internal-Token": env.AI_SERVICE_TOKEN } : {},
    });
  }

  /**
   * Wake the AI service up without waiting for it. Free hosts put idle
   * services to sleep and take up to a minute to start them, so the server
   * pings it as soon as it starts itself, before anyone asks a question.
   */
  wake(): void {
    this.http
      .get("/health", { timeout: 120000 })
      .then(() => console.log("🤖 AI service is up"))
      .catch((err) => console.warn(`AI service didn't answer: ${err.message}`));
  }

  async isHealthy(): Promise<boolean> {
    try {
      const res = await this.http.get("/health", { timeout: 5000 });
      return res.status === 200;
    } catch {
      return false;
    }
  }

  async analyze(data: { files: AIFile[]; projectName: string }): Promise<AnalyzeResponse> {
    const res = await this.http.post("/analyze", data, { timeout: 60000 });
    return res.data;
  }

  async embed(data: { projectId: string; files: AIFile[] }): Promise<EmbedResponse> {
    const res = await this.http.post("/embed", data, {
      timeout: 600000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    return res.data;
  }

  /** Compare the project's files with its index. */
  async embedPlan(data: { projectId: string; files: ManifestEntry[] }): Promise<EmbedPlan> {
    const res = await this.http.post("/embed/plan", data, {
      timeout: 60000,
      maxBodyLength: Infinity,
    });
    return res.data;
  }

  /**
   * Re-embed only the given (added or changed) files and drop deleted ones.
   * Fails with 404 (no index) or 409 (index must be rebuilt with embed()).
   */
  async embedUpdate(data: {
    projectId: string;
    files: AIFile[];
    deleted: string[];
  }): Promise<EmbedResponse> {
    const res = await this.http.post("/embed/update", data, {
      timeout: 600000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });
    return res.data;
  }

  async query(data: { projectId: string; query: string; topK?: number }): Promise<QueryResult[]> {
    const res = await this.http.post("/query", data, { timeout: 30000 });
    return res.data.results;
  }

  /**
   * Ask the AI a question about the project (retrieval-augmented).
   */
  async ask(data: AskRequestBody): Promise<AskResponse> {
    const res = await this.http.post("/ask", data, { timeout: 300000 });
    return res.data;
  }

  /**
   * Ask the AI and receive the answer as it is written.
   *
   * Resolves once the AI service has accepted the request; errors before
   * that (no index, bad request, service down) are thrown like axios errors,
   * so describeAIError works on them. Later failures arrive as `error` events.
   */
  askStream(data: AskRequestBody, signal?: AbortSignal): Promise<AsyncGenerator<AskStreamEvent>> {
    return this.postStream<AskStreamEvent>("/ask/stream", data, signal);
  }

  /** Have the AI write an architecture overview, streamed like askStream. */
  overviewStream(
    data: OverviewRequestBody,
    signal?: AbortSignal
  ): Promise<AsyncGenerator<OverviewStreamEvent>> {
    return this.postStream<OverviewStreamEvent>("/overview/stream", data, signal);
  }

  private async postStream<T>(path: string, data: unknown, signal?: AbortSignal): Promise<AsyncGenerator<T>> {
    const res = await this.http.post(path, data, {
      responseType: "stream",
      // Idle timeout: the model may think (or wait out a rate limit) for a while before the first token
      timeout: 300000,
      signal,
      validateStatus: () => true,
      maxBodyLength: Infinity,
    });

    if (res.status !== 200) {
      const body = await readAll(res.data);
      let detail: unknown = body;
      try {
        detail = JSON.parse(body).detail ?? body;
      } catch {
        // not JSON: keep the raw text
      }
      throw Object.assign(new Error(`AI service responded ${res.status}`), {
        response: { status: res.status, data: { detail } },
      });
    }

    return parseNdjson<T>(res.data);
  }

  /**
   * Remove a project's vector index. Missing indexes are not an error.
   */
  async deleteEmbeddings(projectId: string): Promise<void> {
    await this.http.delete(`/embed/${encodeURIComponent(projectId)}`, {
      timeout: 10000,
    });
  }
}

// Singleton instance
export const aiService = new AIServiceClient();

/**
 * Turn an axios error from the AI service into a readable message.
 */
export function describeAIError(error: any): { status: number; message: string } {
  if (error?.code === "ECONNREFUSED") {
    return { status: 503, message: "Cannot connect to the AI service. Make sure it is running." };
  }
  if (error?.code === "ECONNABORTED" || /timeout/i.test(error?.message ?? "")) {
    return { status: 504, message: "The AI service timed out. Try a smaller codebase or try again." };
  }
  const status = error?.response?.status;
  const detail = error?.response?.data?.detail;
  if (status && detail) {
    return { status: status >= 500 ? 502 : status, message: String(detail) };
  }
  return { status: 500, message: error?.message || "AI service request failed." };
}
