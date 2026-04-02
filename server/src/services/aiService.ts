import axios from "axios";
import { env } from "../config";

interface AnalyzeRequest {
  files: Array<{
    filename: string;
    path: string;
    content: string;
    language: string;
  }>;
  projectName: string;
}

interface AnalyzeResponse {
  summary: string;
  languages: Record<string, number>;
  totalFiles: number;
  totalLines: number;
  structure: string[];
}

interface EmbedRequest {
  projectId: string;
  files: Array<{
    path: string;
    content: string;
    language: string;
  }>;
}

interface QueryRequest {
  projectId: string;
  query: string;
  topK?: number;
}

interface QueryResult {
  path: string;
  content: string;
  score: number;
}

/**
 * Wrapper around the Python FastAPI AI service.
 * This is the bridge between Node.js and the AI engine.
 */
export class AIServiceClient {
  private baseUrl: string;

  constructor() {
    this.baseUrl = env.AI_SERVICE_URL;
  }

  /**
   * Health check on the AI service.
   */
  async isHealthy(): Promise<boolean> {
    try {
      const res = await axios.get(`${this.baseUrl}/health`, { timeout: 5000 });
      return res.status === 200;
    } catch {
      return false;
    }
  }

  /**
   * Send codebase files for analysis.
   */
  async analyze(data: AnalyzeRequest): Promise<AnalyzeResponse> {
    const res = await axios.post(`${this.baseUrl}/analyze`, data, {
      timeout: 60000,
      headers: { "Content-Type": "application/json" },
    });
    return res.data;
  }

  /**
   * Send files for embedding generation and storage.
   */
  async embed(data: EmbedRequest): Promise<{ chunksProcessed: number }> {
    const res = await axios.post(`${this.baseUrl}/embed`, data, {
      timeout: 120000,
      headers: { "Content-Type": "application/json" },
    });
    return res.data;
  }

  /**
   * Semantic search across embedded codebase.
   */
  async query(data: QueryRequest): Promise<QueryResult[]> {
    const res = await axios.post(`${this.baseUrl}/query`, data, {
      timeout: 30000,
      headers: { "Content-Type": "application/json" },
    });
    return res.data.results;
  }
}

// Singleton instance
export const aiService = new AIServiceClient();
