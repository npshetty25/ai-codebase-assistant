#include "analyzers.h"
#include <sstream>
#include <regex>

namespace analyzer {

// Helper to split string into lines
std::vector<std::string> getLines(const std::string& content) {
    std::vector<std::string> lines;
    std::istringstream stream(content);
    std::string line;
    while (std::getline(stream, line)) {
        lines.push_back(line);
    }
    return lines;
}

// ─── Unused Variable Analyzer ────────────────────────────────
std::vector<Issue> UnusedVariableAnalyzer::analyze(const std::string& content,
                                                   const std::string& filename) {
    std::vector<Issue> issues;
    // VERY simplified logic for demonstration:
    // Looks for typical JS/TS/C++ var declarations and assumes unused if not seen again.
    // A real parser (like Clang/Babel) is needed for accurate detection.
    
    auto lines = getLines(content);
    std::regex varDeclRegex(R"(^\s*(?:let|const|var|auto|int|double|string)\s+([a-zA-Z_]\w*)\s*=)");
    
    // Pass 1: find declarations
    std::map<std::string, int> declLines;
    std::map<std::string, int> usageCount;
    
    for (int i = 0; i < lines.size(); ++i) {
        std::smatch match;
        if (std::regex_search(lines[i], match, varDeclRegex)) {
            std::string varName = match[1];
            declLines[varName] = i + 1;
            usageCount[varName] = 0;
        }
    }
    
    // Pass 2: count usages (very naive string matching)
    for (const auto& line : lines) {
        for (auto& pair : usageCount) {
            const std::string& varName = pair.first;
            // Check if var name appears in line (naive)
            std::regex usageRegex("\\b" + varName + "\\b");
            auto words_begin = std::sregex_iterator(line.begin(), line.end(), usageRegex);
            auto words_end = std::sregex_iterator();
            pair.second += std::distance(words_begin, words_end);
        }
    }
    
    // Report unused (usages == 1 meaning only the declaration was found)
    for (const auto& pair : usageCount) {
        if (pair.second <= 1) { // 1 for declaration
            Issue issue;
            issue.type = "unused_variable";
            issue.message = "Variable '" + pair.first + "' is declared but never used.";
            issue.file = filename;
            issue.line = declLines[pair.first];
            issue.severity = Severity::WARNING;
            issue.suggestion = "Remove the variable declaration or ensure it is used.";
            issues.push_back(issue);
        }
    }
    
    return issues;
}

// ─── Long Function Analyzer ─────────────────────────────────
std::vector<Issue> LongFunctionAnalyzer::analyze(const std::string& content,
                                                 const std::string& filename) {
    std::vector<Issue> issues;
    auto lines = getLines(content);
    
    // Naive block tracking using brace counting
    int braceCount = 0;
    int funcStartLine = -1;
    bool inFunction = false;
    
    std::regex funcDeclRegex(R"(^\s*(?:function|const\s+\w+\s*=\s*(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>|class|void|int|auto).*[) {]+)");

    for (int i = 0; i < lines.size(); ++i) {
        std::smatch match;
        if (!inFunction && std::regex_search(lines[i], match, funcDeclRegex)) {
             // Heuristic: looks like a function start
             if (lines[i].find("{") != std::string::npos) {
                 inFunction = true;
                 funcStartLine = i + 1;
                 braceCount = 1;
             }
        } else if (inFunction) {
            for (char c : lines[i]) {
                if (c == '{') braceCount++;
                if (c == '}') braceCount--;
            }
            
            if (braceCount == 0) {
                // Function ended
                int funcLength = (i + 1) - funcStartLine;
                if (funcLength > maxLines_) {
                    Issue issue;
                    issue.type = "long_function";
                    issue.message = "Function is " + std::to_string(funcLength) + " lines long (max allowed is " + std::to_string(maxLines_) + ").";
                    issue.file = filename;
                    issue.line = funcStartLine;
                    issue.severity = Severity::WARNING;
                    issue.suggestion = "Extract smaller, focused helper functions.";
                    issues.push_back(issue);
                }
                inFunction = false;
            }
        }
    }

    return issues;
}

// ─── Complexity Analyzer ────────────────────────────────────
std::vector<Issue> ComplexityAnalyzer::analyze(const std::string& content,
                                               const std::string& filename) {
    std::vector<Issue> issues;
    auto lines = getLines(content);
    
    // Naive cyclomatic complexity per file 
    // (A real tool tracks per-function complexity)
    int currentComplexity = 1;
    
    std::regex branchingRegex(R"(\b(?:if|for|while|case|catch|&&|\|\||\?)\b)");
    
    for (int i = 0; i < lines.size(); ++i) {
        auto words_begin = std::sregex_iterator(lines[i].begin(), lines[i].end(), branchingRegex);
        auto words_end = std::sregex_iterator();
        currentComplexity += std::distance(words_begin, words_end);
    }
    
    if (currentComplexity > threshold_ * 5) { // Assuming threshold is per function, scaled for file
        Issue issue;
        issue.type = "high_complexity";
        issue.message = "File has a high combined branching complexity (" + std::to_string(currentComplexity) + ").";
        issue.file = filename;
        issue.line = 1;
        issue.severity = Severity::WARNING;
        issue.suggestion = "Refactor complex logic, reduce nested conditions.";
        issues.push_back(issue);
    }

    return issues;
}

// ─── Metrics Calculator ─────────────────────────────────────
FileMetrics MetricsCalculator::calculate(const std::string& content,
                                         const std::string& filename) {
    FileMetrics metrics;
    metrics.filename = filename;
    
    auto lines = getLines(content);
    metrics.totalLines = lines.size();
    
    std::regex funcDeclRegex(R"(^\s*(?:function|const\s+\w+\s*=\s*(?:\([^)]*\)|[a-zA-Z_]\w*)\s*=>)\s*)");
    
    for (const auto& line : lines) {
        std::string trimmed = line;
        // Basic trim
        trimmed.erase(0, trimmed.find_first_not_of(" \t\r\n"));
        
        if (trimmed.empty()) {
            metrics.blankLines++;
        } else if (trimmed.compare(0, 2, "//") == 0 || trimmed.compare(0, 2, "/*") == 0 || trimmed.compare(0, 1, "*") == 0) {
            metrics.commentLines++;
        } else {
            metrics.codeLines++;
            if (std::regex_search(trimmed, funcDeclRegex)) {
                metrics.functionCount++;
            }
        }
    }
    
    if (metrics.functionCount > 0) {
        metrics.avgFunctionLength = static_cast<double>(metrics.codeLines) / metrics.functionCount;
    }
    
    return metrics;
}

} // namespace analyzer
