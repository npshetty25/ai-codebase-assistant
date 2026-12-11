import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { env } from "../config";

export interface CppAnalysisResult {
  issues: Array<{
    type: string;
    message: string;
    file: string;
    line: number;
    severity: string;
    suggestion: string;
  }>;
  metrics: Array<{
    filename: string;
    totalLines: number;
    codeLines: number;
    commentLines: number;
    blankLines: number;
    functionCount: number;
    avgFunctionLength: number;
    maxComplexity: number;
  }>;
  summary: {
    totalFiles: number;
    totalIssues: number;
  };
}

const TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 50 * 1024 * 1024;

/**
 * Find the analyzer binary: CPP_ANALYZER_PATH if set, otherwise the usual
 * CMake output locations for Windows (Debug/Release) and Linux/macOS.
 */
function resolveExecutable(): string | null {
  if (env.CPP_ANALYZER_PATH) {
    return fs.existsSync(env.CPP_ANALYZER_PATH) ? env.CPP_ANALYZER_PATH : null;
  }
  const buildDir = path.resolve(__dirname, "../../../cpp-analyzer/build");
  const exe = process.platform === "win32" ? "cpp-analyzer.exe" : "cpp-analyzer";
  const candidates = [
    path.join(buildDir, "Release", exe),
    path.join(buildDir, "Debug", exe),
    path.join(buildDir, exe),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export class CppAnalyzerService {
  isAvailable(): boolean {
    return resolveExecutable() !== null;
  }

  /**
   * Run the C++ analyzer CLI on a project directory.
   * File paths in the result are relative to dirPath.
   */
  async analyzeDirectory(dirPath: string): Promise<CppAnalysisResult> {
    const executable = resolveExecutable();
    if (!executable) {
      throw new Error(
        "C++ analyzer binary not found. Build it with `cmake -B build && cmake --build build` " +
          "in cpp-analyzer/, or set CPP_ANALYZER_PATH."
      );
    }

    return new Promise((resolve, reject) => {
      const child = spawn(executable, [dirPath], { windowsHide: true });
      let stdout = "";
      let stderr = "";
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };

      const timer = setTimeout(() => {
        child.kill();
        finish(() => reject(new Error("C++ analyzer timed out.")));
      }, TIMEOUT_MS);

      child.stdout.on("data", (data) => {
        stdout += data.toString();
        if (stdout.length > MAX_OUTPUT_BYTES) {
          child.kill();
          finish(() => reject(new Error("C++ analyzer output was too large.")));
        }
      });

      child.stderr.on("data", (data) => {
        stderr += data.toString();
      });

      child.on("close", (code) => {
        if (code !== 0) {
          return finish(() =>
            reject(new Error(`C++ analyzer exited with code ${code}. ${stderr.trim()}`))
          );
        }
        try {
          const start = stdout.indexOf("{");
          if (start === -1) throw new Error("no JSON in output");
          const result = JSON.parse(stdout.substring(start)) as CppAnalysisResult;
          finish(() => resolve(result));
        } catch (err: any) {
          finish(() => reject(new Error(`Could not read C++ analyzer output: ${err.message}`)));
        }
      });

      child.on("error", (err) => {
        finish(() => reject(new Error(`Failed to start C++ analyzer: ${err.message}`)));
      });
    });
  }
}

export const cppAnalyzerService = new CppAnalyzerService();
