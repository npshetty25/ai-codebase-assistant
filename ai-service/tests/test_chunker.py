from app.services.chunker import chunk_code


def make(n: int) -> str:
    return "\n".join(f"line {i}" for i in range(1, n + 1))


def test_small_file_is_one_chunk():
    chunks = chunk_code(make(10), "a.py", "python", chunk_size=40, chunk_overlap=8)
    assert len(chunks) == 1
    assert (chunks[0].start_line, chunks[0].end_line) == (1, 10)


def test_windows_overlap_and_cover_whole_file():
    chunks = chunk_code(make(100), "a.py", "python", chunk_size=40, chunk_overlap=8)
    ranges = [(c.start_line, c.end_line) for c in chunks]
    assert ranges == [(1, 40), (33, 72), (65, 100)]
    assert [c.chunk_index for c in chunks] == [0, 1, 2]


def test_no_trailing_chunk_inside_previous_one():
    # 72 lines: the second window ends exactly at the end of the file
    chunks = chunk_code(make(72), "a.py", "python", chunk_size=40, chunk_overlap=8)
    assert [(c.start_line, c.end_line) for c in chunks] == [(1, 40), (33, 72)]


def test_blank_file_has_no_chunks():
    assert chunk_code("\n\n   \n", "a.py", "python") == []
