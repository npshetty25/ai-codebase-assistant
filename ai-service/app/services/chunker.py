"""
Code Chunking Service.
Splits source code into overlapping chunks for embedding generation.
"""
from dataclasses import dataclass
from app.core import settings


@dataclass
class CodeChunk:
    """A chunk of code with its metadata."""
    content: str
    path: str
    language: str
    chunk_index: int
    start_line: int
    end_line: int


def chunk_code(
    content: str,
    path: str,
    language: str,
    chunk_size: int | None = None,
    chunk_overlap: int | None = None,
) -> list[CodeChunk]:
    """
    Split source code into overlapping chunks of approximately `chunk_size` lines.

    Strategy:
    - Splits by lines to preserve code structure.
    - Uses overlap so no context is lost at boundaries.
    - Each chunk gets metadata for reconstruction.
    """
    cs = chunk_size or settings.CHUNK_SIZE
    co = chunk_overlap or settings.CHUNK_OVERLAP


    lines = content.split("\n")
    total_lines = len(lines)

    if total_lines == 0 or not content.strip():
        return []

    # If the file is smaller than chunk_size, return it as one chunk
    if total_lines <= cs:
        return [
            CodeChunk(
                content=content,
                path=path,
                language=language,
                chunk_index=0,
                start_line=1,
                end_line=total_lines,
            )
        ]

    chunks: list[CodeChunk] = []
    start = 0
    chunk_index = 0

    while start < total_lines:
        end = min(start + cs, total_lines)
        chunk_lines = lines[start:end]
        chunk_content = "\n".join(chunk_lines)

        if not chunk_content.strip():
            start += cs - co
            if cs - co <= 0:
                break
            continue

        chunks.append(
            CodeChunk(
                content=chunk_content,
                path=path,
                language=language,
                chunk_index=chunk_index,
                start_line=start + 1,  # 1-indexed
                end_line=end,
            )
        )

        chunk_index += 1

        # Last chunk reached the end of the file: stop, otherwise the next
        # window would only repeat lines already covered
        if end >= total_lines:
            break

        start += cs - co  # Move forward with overlap

        # Prevent infinite loop if overlap >= chunk_size
        if cs - co <= 0:
            break

    return chunks
