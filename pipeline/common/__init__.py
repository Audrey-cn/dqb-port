"""Shared helpers for the DQB extraction pipeline.

Entry scripts are run with ``python -I`` (isolated mode, because the game folder is
untrusted input), so they must put the pipeline root on ``sys.path`` themselves
before importing this package::

    import os, sys
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from common import game

Nothing here writes into the original build; every path is opened read-only.
"""
