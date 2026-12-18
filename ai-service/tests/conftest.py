import os
import sys
from pathlib import Path

# Make `app` importable and keep test indexes out of the real storage folder
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("INDEX_STORAGE_DIR", str(ROOT / "storage" / "test_indexes"))
os.environ["MONGO_URI"] = ""  # tests use the file store unless a test sets its own
