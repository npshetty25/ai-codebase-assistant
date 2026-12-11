#include "engine.h"
#include <algorithm>
#include <cctype>
#include <fstream>
#include <iostream>
#include <set>

namespace analyzer {

CodeAnalyzerEngine::CodeAnalyzerEngine() {
    // Register default analyzers
    addAnalyzer(std::make_unique<UnusedVariableAnalyzer>());
    addAnalyzer(std::make_unique<LongFunctionAnalyzer>());
    addAnalyzer(std::make_unique<ComplexityAnalyzer>());
}

void CodeAnalyzerEngine::addAnalyzer(std::unique_ptr<IAnalyzer> analyzer) {
    analyzers_.push_back(std::move(analyzer));
}

AnalysisResult CodeAnalyzerEngine::analyzeContent(const std::string& content,
                                                  const std::string& filename) {
    AnalysisResult result;
    result.totalFiles = 1;

    // Calculate metrics
    result.fileMetrics.push_back(metricsCalc_.calculate(content, filename));

    // Run all analyzers
    for (const auto& analyzer : analyzers_) {
        auto issues = analyzer->analyze(content, filename);
        result.issues.insert(result.issues.end(), issues.begin(), issues.end());
    }
    
    result.totalIssues = result.issues.size();

    return result;
}

AnalysisResult CodeAnalyzerEngine::analyzeFile(const std::string& filepath,
                                               const std::string& displayName) {
    std::ifstream file(filepath, std::ios::binary);
    if (!file.is_open()) {
        std::cerr << "Error: Could not open file " << filepath << "\n";
        return AnalysisResult{};
    }

    std::string content((std::istreambuf_iterator<char>(file)),
                         std::istreambuf_iterator<char>());

    return analyzeContent(content, displayName.empty() ? filepath : displayName);
}

namespace {

const std::set<std::string> kExtensions = {
    ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs",
    ".c", ".cc", ".cpp", ".cxx", ".h", ".hpp",
    ".java", ".cs", ".go", ".py", ".kt", ".swift", ".rs", ".php",
};

const std::set<std::string> kSkipDirs = {
    "node_modules", ".git", "dist", "build", "vendor", "__pycache__", "venv", ".venv",
};

} // namespace

AnalysisResult CodeAnalyzerEngine::analyzeDirectory(const std::string& dirPath) {
    namespace fs = std::filesystem;
    AnalysisResult combinedResult;
    const fs::path root(dirPath);

    try {
        auto it = fs::recursive_directory_iterator(
            root, fs::directory_options::skip_permission_denied);
        for (; it != fs::recursive_directory_iterator(); ++it) {
            const auto& entry = *it;
            const std::string name = entry.path().filename().string();

            if (entry.is_directory()) {
                if (kSkipDirs.count(name)) it.disable_recursion_pending();
                continue;
            }
            if (!entry.is_regular_file()) continue;

            std::string ext = entry.path().extension().string();
            std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);
            if (!kExtensions.count(ext)) continue;

            // Report paths relative to the analyzed folder, with forward slashes
            std::string rel = fs::relative(entry.path(), root).generic_string();

            auto fileResult = analyzeFile(entry.path().string(), rel);
            combinedResult.totalFiles++;
            combinedResult.fileMetrics.insert(combinedResult.fileMetrics.end(),
                                              fileResult.fileMetrics.begin(),
                                              fileResult.fileMetrics.end());
            combinedResult.issues.insert(combinedResult.issues.end(),
                                         fileResult.issues.begin(),
                                         fileResult.issues.end());
        }
    } catch (const std::exception& e) {
        std::cerr << "Directory analysis error: " << e.what() << "\n";
    }

    combinedResult.totalIssues = static_cast<int>(combinedResult.issues.size());
    return combinedResult;
}

} // namespace analyzer
