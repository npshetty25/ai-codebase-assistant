import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

interface EnvConfig {
  PORT: number;
  NODE_ENV: string;
  MONGO_URI: string;
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  AI_SERVICE_URL: string;
  AI_SERVICE_TOKEN: string;
  CLIENT_URL: string;
  CPP_ANALYZER_PATH: string;
  UPLOAD_DIR: string;
  GITHUB_TOKEN: string;
  GITHUB_API_URL: string;
}

const getEnv = (key: string, fallback?: string): string => {
  const value = process.env[key] ?? fallback;
  if (value === undefined) {
    throw new Error(`❌ Missing required environment variable: ${key}`);
  }
  return value;
};

export const env: EnvConfig = {
  PORT: parseInt(getEnv("PORT", "5000"), 10),
  NODE_ENV: getEnv("NODE_ENV", "development"),
  MONGO_URI: getEnv("MONGO_URI"),
  JWT_SECRET: getEnv("JWT_SECRET"),
  JWT_EXPIRES_IN: getEnv("JWT_EXPIRES_IN", "7d"),
  AI_SERVICE_URL: getEnv("AI_SERVICE_URL", "http://localhost:8000"),
  AI_SERVICE_TOKEN: getEnv("AI_SERVICE_TOKEN", ""),
  CLIENT_URL: getEnv("CLIENT_URL", "http://localhost:5173"),
  CPP_ANALYZER_PATH: getEnv("CPP_ANALYZER_PATH", ""),
  UPLOAD_DIR: getEnv("UPLOAD_DIR", ""),
  // Optional: raises GitHub's limit for imports from 60 to 5000 requests/hour
  GITHUB_TOKEN: getEnv("GITHUB_TOKEN", ""),
  GITHUB_API_URL: getEnv("GITHUB_API_URL", "https://api.github.com"),
};
