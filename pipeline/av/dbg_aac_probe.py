#!/usr/bin/env python3
"""Scratch: time one opus->aac conversion and two ffmpeg duration probes."""
import json
import pathlib
import subprocess
import sys
import time

ROOT = pathlib.Path("/Users/audrey/项目/dqb-port")
FFMPEG = ROOT / ".venv/lib/python3.14/site-packages/imageio_ffmpeg/binaries/ffmpeg-macos-aarch64-v9.0"
src = ROOT / "pipeline/out/av/audio/bgm_0.opus"
out = pathlib.Path("/tmp/aac_probe_bgm_0.m4a")

t0 = time.time()
r = subprocess.run([str(FFMPEG), "-hide_banner", "-nostdin", "-y", "-i", str(src),
                    "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(out)],
                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
print("encode rc", r.returncode, "elapsed %.2fs" % (time.time() - t0), "size", out.stat().st_size if out.exists() else 0)
print("stderr tail:\n", r.stderr[-500:])

t0 = time.time()
r2 = subprocess.run([str(FFMPEG), "-hide_banner", "-nostdin", "-i", str(out), "-f", "null", "-nostats", "-progress", "pipe:1", "-"],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
print("null rc", r2.returncode, "elapsed %.2fs" % (time.time() - t0))
lines = [l for l in r2.stdout.splitlines() if l.startswith("out_time")]
print("stdout tail:", lines[-3:])
print("stderr tail:", r2.stderr[-300:])

r3 = subprocess.run([str(FFMPEG), "-hide_banner", "-nostdin", "-i", str(src), "-f", "null", "-nostats", "-progress", "pipe:1", "-"],
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
lines3 = [l for l in r3.stdout.splitlines() if l.startswith("out_time")]
print("opus null lines:", lines3[-2:])
subprocess.run(["rm", "-f", str(out)])
