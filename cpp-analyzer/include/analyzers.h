#pragma once
#include "types.h"
#include <string>
#include <vector>

namespace analyzer {

// ─── Abstract Base Class ─────────────────────────────────────
class IAnalyzer {
public:
    virtual ~IAnalyzer() = default;
    virtual std::vector<Issue> analyze(const std::string& content,
                                       const std::string& filename) = 0;
    virtual std::string name() const = 0;
};

// ─── Unused Variable Detector ────────────────────────────────
class UnusedVariableAnalyzer : public IAnalyzer {
public:
    std::vector<Issue> analyze(const std::string& content,
                               const std::string& filename) override;
    std::string name() const override { return "UnusedVariableAnalyzer"; }
};

// ─── Long Function Detector ─────────────────────────────────
class LongFunctionAnalyzer : public IAnalyzer {
public:
    explicit LongFunctionAnalyzer(int maxLines = 50) : maxLines_(maxLines) {}
    std::vector<Issue> analyze(const std::string& content,
                               const std::string& filename) override;
    std::string name() const override { return "LongFunctionAnalyzer"; }
private:
    int maxLines_;
};

// ─── Cyclomatic Complexity Analyzer ──────────────────────────
class ComplexityAnalyzer : public IAnalyzer {
public:
    explicit ComplexityAnalyzer(int threshold = 10) : threshold_(threshold) {}
    std::vector<Issue> analyze(const std::string& content,
                               const std::string& filename) override;
    std::string name() const override { return "ComplexityAnalyzer"; }
private:
    int threshold_;
};

// ─── Metrics Calculator ─────────────────────────────────────
class MetricsCalculator {
public:
    FileMetrics calculate(const std::string& content,
                          const std::string& filename);
};

} // namespace analyzer
