import { IProject } from "../models";
import { ApiError } from "../utils";
import {
  aiService,
  describeAIError,
  AskHistoryTurn,
  AskResponse,
  AskStreamEvent,
} from "./aiService";

const MAX_QUESTION_CHARS = 4000;
// The AI service accepts at most this many characters per history turn
export const MAX_HISTORY_TURN_CHARS = 20000;

/** Shorten long turns (e.g. long earlier answers) so the AI service accepts them. */
export function clipHistory(history: AskHistoryTurn[]): AskHistoryTurn[] {
  return history.map((t) =>
    t.content.length > MAX_HISTORY_TURN_CHARS
      ? { ...t, content: t.content.slice(0, MAX_HISTORY_TURN_CHARS - 20) + "\n[…shortened]" }
      : t
  );
}

/**
 * Check a question can be asked about this project. Returns the trimmed question.
 */
function validateQuestion(project: IProject, question: string): string {
  const q = question.trim();
  if (!q) {
    throw ApiError.badRequest("Please type a question.");
  }
  if (q.length > MAX_QUESTION_CHARS) {
    throw ApiError.badRequest(`Questions can be at most ${MAX_QUESTION_CHARS} characters.`);
  }
  if (!project.metadata?.embeddedAt) {
    throw ApiError.badRequest(
      "This project isn't indexed yet. Open the Search tab and click \"Generate Embeddings\" first."
    );
  }
  return q;
}

function toApiError(error: unknown): ApiError {
  const { status, message } = describeAIError(error);
  return new ApiError(status, message, status < 500);
}

/**
 * Ask Claude a question about a project's code and wait for the whole answer.
 *
 * Throws ApiError with a user-facing message on any failure.
 */
export async function askProjectQuestion(
  project: IProject,
  question: string,
  history: AskHistoryTurn[] = []
): Promise<AskResponse> {
  const q = validateQuestion(project, question);
  try {
    return await aiService.ask({
      projectId: String(project._id),
      projectName: project.name,
      question: q,
      history: clipHistory(history),
      topK: 8,
    });
  } catch (error) {
    throw toApiError(error);
  }
}

/**
 * Ask Claude a question and receive the answer as it is written.
 * Shared by the streaming REST endpoint (SSE) and the chat socket.
 *
 * Throws ApiError if the question can't be asked at all (before anything is
 * streamed). After that, failures are delivered as a final `error` event, so
 * consumers only need to handle events. Aborting `signal` ends the stream quietly.
 */
export async function streamProjectQuestion(
  project: IProject,
  question: string,
  history: AskHistoryTurn[] = [],
  signal?: AbortSignal,
  options: { agent?: boolean } = {}
): Promise<AsyncGenerator<AskStreamEvent>> {
  const q = validateQuestion(project, question);

  let upstream: AsyncGenerator<AskStreamEvent>;
  try {
    upstream = await aiService.askStream(
      {
        projectId: String(project._id),
        projectName: project.name,
        question: q,
        history: clipHistory(history),
        topK: 8,
        ...(options.agent ? { agent: true } : {}),
      },
      signal
    );
  } catch (error) {
    throw toApiError(error);
  }

  return endWithDoneOrError(upstream, signal, "The AI service stopped before finishing the answer.");
}

/**
 * Pass events through until `done` or `error`. A failure or an early end
 * becomes a final `error` event, so consumers only need to handle events.
 * Aborting `signal` ends the stream quietly.
 */
export async function* endWithDoneOrError<T extends { type: string }>(
  upstream: AsyncGenerator<T>,
  signal: AbortSignal | undefined,
  unfinished: string
): AsyncGenerator<T | { type: "error"; status: number; message: string }> {
  try {
    for await (const event of upstream) {
      yield event;
      if (event.type === "done" || event.type === "error") return;
    }
  } catch (error) {
    if (signal?.aborted) return;
    console.error("AI stream failed:", error);
    const { status, message } = describeAIError(error);
    yield { type: "error", status, message };
    return;
  }
  if (!signal?.aborted) {
    yield { type: "error", status: 502, message: unfinished };
  }
}
