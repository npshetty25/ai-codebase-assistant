#pragma once
#include <string>
#include <vector>
#include <map>

namespace analyzer {

// ─── Severity Levels ─────────────────────────────────────────
enum class Severity { INFO, WARNING, ERROR };

// ─── Single Analysis Issue ───────────────────────────────────
struct Issue {
    std::string type;        // "unused_variable", "long_function", "high_complexity"
    std::string message;
    std::string file;
    int line;
    Severity severity;
    std::string suggestion;

    std::string severityStr() const {
        switch (severity) {
            case Severity::INFO: return "info";
            case Severity::WARNING: return "warning";
            case Severity::ERROR: return "error";
            default: return "unknown";
        }
    }
};

// ─── File Metrics ────────────────────────────────────────────
struct FileMetrics {
    std::string filename;
    int totalLines = 0;
    int codeLines = 0;
    int commentLines = 0;
    int blankLines = 0;
    int functionCount = 0;
    double avgFunctionLength = 0;
    double maxComplexity = 0;
};

// ─── Analysis Result ─────────────────────────────────────────
struct AnalysisResult {
    std::vector<Issue> issues;
    std::vector<FileMetrics> fileMetrics;
    int totalFiles = 0;
    int totalIssues = 0;

    std::string toJSON() const;
};

} // namespace analyzer
