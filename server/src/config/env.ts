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
  CLIENT_DIR: string;
  GITHUB_TOKEN: string;
  GITHUB_API_URL: string;
  COOKIE_SAMESITE: string;
  COOKIE_SECURE: boolean;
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
  // Render sets RENDER_EXTERNAL_URL: when the server also serves the app, that's its address
  CLIENT_URL: getEnv("CLIENT_URL", process.env.RENDER_EXTERNAL_URL || "http://localhost:5173"),
  CPP_ANALYZER_PATH: getEnv("CPP_ANALYZER_PATH", ""),
  UPLOAD_DIR: getEnv("UPLOAD_DIR", ""),
  // Optional: folder with the built client (client/dist). When set, the server
  // serves the app too, so app and API share one address (single-service hosting).
  CLIENT_DIR: getEnv("CLIENT_DIR", ""),
  // Optional: raises GitHub's limit for imports from 60 to 5000 requests/hour
  GITHUB_TOKEN: getEnv("GITHUB_TOKEN", ""),
  GITHUB_API_URL: getEnv("GITHUB_API_URL", "https://api.github.com"),
  // Auth cookie. "lax" works when client and server share a site (any ports
  // on one host). Use "none" (forces Secure, needs HTTPS) for different sites.
  COOKIE_SAMESITE: getEnv("COOKIE_SAMESITE", "lax"),
  // Send the cookie over HTTPS only. Defaults to true in production.
  // (empty counts as unset)
  COOKIE_SECURE: (process.env.COOKIE_SECURE || (process.env.NODE_ENV === "production" ? "true" : "false")) === "true",
};
