# W9-FIX1 (kept name): thin delegate to the canonical library.
# Run: .venv/bin/python -I pipeline/art/w9fix_resolve.py
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from art.w9fix_bodies import main  # noqa: E402

main()
