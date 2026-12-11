#pragma once
#include "analyzers.h"
#include <memory>
#include <vector>
#include <filesystem>

namespace analyzer {

// ─── Engine: Orchestrates all analyzers ──────────────────────
class CodeAnalyzerEngine {
public:
    CodeAnalyzerEngine();

    // Register a custom analyzer
    void addAnalyzer(std::unique_ptr<IAnalyzer> analyzer);

    // Analyze a single file's content
    AnalysisResult analyzeContent(const std::string& content,
                                  const std::string& filename);

    // Analyze a file from disk. displayName is the path shown in results
    // (defaults to filepath).
    AnalysisResult analyzeFile(const std::string& filepath,
                               const std::string& displayName = "");

    // Analyze an entire directory
    AnalysisResult analyzeDirectory(const std::string& dirPath);

private:
    std::vector<std::unique_ptr<IAnalyzer>> analyzers_;
    MetricsCalculator metricsCalc_;
};

} // namespace analyzer
