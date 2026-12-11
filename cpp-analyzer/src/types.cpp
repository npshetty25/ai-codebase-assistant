#include "types.h"
#include <cstdio>
#include <sstream>

namespace analyzer {

// Escape a string for use inside a JSON string literal
static std::string esc(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

std::string AnalysisResult::toJSON() const {
    std::ostringstream json;
    json << "{\n";
    
    // Issues
    json << "  \"issues\": [\n";
    for (size_t i = 0; i < issues.size(); ++i) {
        const auto& issue = issues[i];
        json << "    {\n";
        json << "      \"type\": \"" << esc(issue.type) << "\",\n";
        json << "      \"message\": \"" << esc(issue.message) << "\",\n";
        json << "      \"file\": \"" << esc(issue.file) << "\",\n";
        json << "      \"line\": " << issue.line << ",\n";
        json << "      \"severity\": \"" << issue.severityStr() << "\",\n";
        json << "      \"suggestion\": \"" << esc(issue.suggestion) << "\"\n";
        json << "    }" << (i < issues.size() - 1 ? "," : "") << "\n";
    }
    json << "  ],\n";

    // Metrics
    json << "  \"metrics\": [\n";
    for (size_t i = 0; i < fileMetrics.size(); ++i) {
        const auto& metric = fileMetrics[i];
        json << "    {\n";
        json << "      \"filename\": \"" << esc(metric.filename) << "\",\n";
        json << "      \"totalLines\": " << metric.totalLines << ",\n";
        json << "      \"codeLines\": " << metric.codeLines << ",\n";
        json << "      \"commentLines\": " << metric.commentLines << ",\n";
        json << "      \"blankLines\": " << metric.blankLines << ",\n";
        json << "      \"functionCount\": " << metric.functionCount << ",\n";
        json << "      \"avgFunctionLength\": " << metric.avgFunctionLength << ",\n";
        json << "      \"maxComplexity\": " << metric.maxComplexity << "\n";
        json << "    }" << (i < fileMetrics.size() - 1 ? "," : "") << "\n";
    }
    json << "  ],\n";

    // Summary
    json << "  \"summary\": {\n";
    json << "    \"totalFiles\": " << totalFiles << ",\n";
    json << "    \"totalIssues\": " << totalIssues << "\n";
    json << "  }\n";
    
    json << "}\n";
    return json.str();
}

} // namespace analyzer
