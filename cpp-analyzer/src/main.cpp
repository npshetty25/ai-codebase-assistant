#include "engine.h"
#include <iostream>
#include <string>

void printUsage(const char* progName) {
    std::cerr << "Usage: " << progName << " <file_or_directory_path>\n";
    std::cerr << "Outputs analysis results in JSON format to stdout.\n";
}

int main(int argc, char* argv[]) {
    if (argc != 2) {
        printUsage(argv[0]);
        return 1;
    }

    std::string path = argv[1];
    analyzer::CodeAnalyzerEngine engine;
    analyzer::AnalysisResult result;

    try {
        if (std::filesystem::is_directory(path)) {
            result = engine.analyzeDirectory(path);
        } else if (std::filesystem::is_regular_file(path)) {
            result = engine.analyzeFile(path);
        } else {
            std::cerr << "Error: Path does not exist or is not a file/directory.\n";
            return 1;
        }

        std::cout << result.toJSON() << std::endl;
        return 0;

    } catch (const std::exception& e) {
        std::cerr << "Error during analysis: " << e.what() << "\n";
        return 1;
    }
}
