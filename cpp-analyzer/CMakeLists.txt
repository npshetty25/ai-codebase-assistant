# CMake configuration for the C++ Analyzer
cmake_minimum_required(VERSION 3.10)
project(CodeAnalyzer VERSION 1.0)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED True)

# Include directories
include_directories(include)

# Source files
set(SOURCES
    src/types.cpp
    src/analyzers.cpp
    src/engine.cpp
    src/main.cpp
)

# Executable
add_executable(cpp-analyzer ${SOURCES})

# MinGW: link the C++ runtime statically so the .exe runs without extra DLLs
if(MINGW)
    target_link_options(cpp-analyzer PRIVATE -static)
endif()

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()
