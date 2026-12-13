"""ART workstream of the DQB1 extraction pipeline.

Entry scripts are run from the repo root with::

    .venv/bin/python -I pipeline/art/<script>.py [args]

The game folder is untrusted input: every script uses ``python -I``, puts the pipeline root
on ``sys.path`` itself and only ever *reads* from the original build.
"""
