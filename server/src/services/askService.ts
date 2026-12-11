import { IProject } from "../models";
import { ApiError } from "../utils";
import { aiService, describeAIError, AskHistoryTurn, AskResponse } from "./aiService";

const MAX_QUESTION_CHARS = 4000;

/**
 * Ask Claude a question about a project's code.
 * Shared by the REST endpoint and the chat socket.
 *
 * Throws ApiError with a user-facing message on any failure.
 */
export async function askProjectQuestion(
  project: IProject,
  question: string,
  history: AskHistoryTurn[] = []
): Promise<AskResponse> {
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

  try {
    return await aiService.ask({
      projectId: String(project._id),
      projectName: project.name,
      question: q,
      history,
      topK: 8,
    });
  } catch (error) {
    const { status, message } = describeAIError(error);
    throw new ApiError(status, message, status < 500);
  }
}
