"""
Code Analysis Service.
Processes source code files and generates a structured summary.
"""
from collections import defaultdict
from app.models import FileInput, AnalyzeResponse, LanguageBreakdown


def analyze_codebase(
    files: list[FileInput], project_name: str
) -> AnalyzeResponse:
    """
    Analyze a set of source code files and produce a summary report.
    This is a rule-based analyzer — designed to be extended with
    LLM-powered summarization in the future.
    """
    total_files = len(files)
    total_lines = 0
    lang_files: dict[str, int] = defaultdict(int)
    lang_lines: dict[str, int] = defaultdict(int)
    structure: list[str] = []

    for f in files:
        lines = f.content.count("\n") + 1
        total_lines += lines
        lang_files[f.language] += 1
        lang_lines[f.language] += lines
        structure.append(f.path)

    # Sort structure for clean directory tree output
    structure.sort()

    # Build language breakdown
    breakdown: list[LanguageBreakdown] = []
    for lang, count in sorted(lang_files.items(), key=lambda x: -x[1]):
        breakdown.append(
            LanguageBreakdown(
                language=lang,
                file_count=count,
                line_count=lang_lines[lang],
                percentage=round((count / total_files) * 100, 1),
            )
        )

    # Determine primary language
    primary_lang = breakdown[0].language if breakdown else "unknown"

    # Generate human-readable summary
    summary = _generate_summary(
        project_name, total_files, total_lines, primary_lang, breakdown
    )

    avg_file_size = round(total_lines / total_files, 1) if total_files > 0 else 0

    return AnalyzeResponse(
        summary=summary,
        languages=dict(lang_files),
        language_breakdown=breakdown,
        total_files=total_files,
        total_lines=total_lines,
        structure=structure,
        avg_file_size_lines=avg_file_size,
    )


def _generate_summary(
    project_name: str,
    total_files: int,
    total_lines: int,
    primary_lang: str,
    breakdown: list[LanguageBreakdown],
) -> str:
    """Generate a descriptive summary of the codebase."""
    lang_list = ", ".join(
        f"{b.language} ({b.file_count} files, {b.percentage}%)"
        for b in breakdown[:5]
    )

    size_category = "small"
    if total_lines > 10000:
        size_category = "large"
    elif total_lines > 2000:
        size_category = "medium-sized"

    summary = (
        f'"{project_name}" is a {size_category} {primary_lang} project '
        f"containing {total_files} source files with {total_lines:,} total lines of code. "
        f"Languages used: {lang_list}. "
        f"Average file size: {round(total_lines / max(total_files, 1), 1)} lines."
    )

    return summary
