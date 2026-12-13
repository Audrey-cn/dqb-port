#!/usr/bin/env python3
"""Build pipeline/out/av/cue_map.json — the game-level sound -> file map.

Emits, for every sound-naming row of BGMAsset / MEAsset / SEAsset /
FootstepsAsset, the full chain down to the extracted opus file:

  table row (_FileName / SE id)  ==  ACB cue name   [ghidra: GetBGMResourcePath
  RVA 0x521F60 etc. return row+0x58 = _FileName; BOX.SoundManager$$loadQues RVA
  0x8254C0 keys m_Sounds by SoundQueData.CueName from CriAtomExAcb.GetCueInfoList]
  -> Cue row (CueIndex) -> Sequence[ReferenceIndex] -> Track -> TrackEvent
  -> Synth -> Waveform -> StreamAwbId (bgm) / MemoryAwbId (se) -> stream index
  -> av/audio/bgm_<n>.opus | av/audio/se_<n>.opus

Also emits stageBgmBindings (StageBGMAsset -> BGM ids), fadeProfiles
(SoundFadeoutTimeAsset) and cueByName (every ACB cue incl. table-unreferenced
sub-cues). Prints a per-kind coverage table.

usage: .venv/bin/python -I pipeline/av/build_cue_map.py
"""
from __future__ import annotations

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cue_resolve import resolve  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GOP = os.path.join(REPO, "pipeline", "out", "data", "gop")
AV = os.path.join(REPO, "pipeline", "out", "av")


def gop(name):
    with open(os.path.join(GOP, "%s.json" % name), encoding="utf-8") as f:
        return json.load(f)["assetList"]


def main():
    manifest = json.load(open(os.path.join(AV, "manifest.json"), encoding="utf-8"))
    meta_by_id = {e["id"]: e for e in manifest if e["kind"] == "audio"}

    bgm_res, bgm_prob, _ = resolve("bgm")
    se_res, se_prob, _ = resolve("se")
    assert not bgm_prob and not se_prob, (bgm_prob[:3], se_prob[:3])

    def resolve_name(cue_name):
        """cue name -> {bank, cueId, streams:[...], files:[...]} or None."""
        for bank, res in (("bgm", bgm_res), ("se", se_res)):
            if cue_name in res:
                r = res[cue_name]
                out = {"bank": bank, "cueId": r["cueId"], "seqType": r["seqType"],
                       "nrw": r["nrw"], "streams": [], "files": []}
                for s in r["streams"]:
                    fid = "%s_%d" % (bank, s["stream"])
                    e = meta_by_id.get(fid)
                    loop = True if s["loop"]["flag"] == 2 else False
                    out["streams"].append({
                        "streamIndex": s["stream"],
                        "file": "av/audio/%s.opus" % fid,
                        "durationMs": e["meta"]["durationMs"] if e else None,
                        "loop": loop,
                        "loopFlag": s["loop"]["flag"],
                        "loopStartMs": (round(s["loop"]["start"] * 1000 / s["loop"]["rate"])
                                        if s["loop"]["start"] is not None else None),
                        "loopEndMs": (round(s["loop"]["end"] * 1000 / s["loop"]["rate"])
                                      if s["loop"]["end"] is not None else None),
                        "channels": s["channels"],
                    })
                    out["files"].append("av/audio/%s.opus" % fid)
                return out
        return None

    entries = []
    unlinked = []

    def add(table, row_id, name_ja, kind, cue_name, evidence, role=None):
        if not cue_name:
            return
        r = resolve_name(cue_name)
        if r is None:
            unlinked.append((table, row_id, cue_name))
            return
        s0 = r["streams"][0] if r["streams"] else None
        entry = {
            "table": table,
            "rowId": row_id,
            "name": name_ja,
            "kind": kind,
            "cueName": cue_name,
            "cueId": r["cueId"],
            "streamIndex": s0["streamIndex"] if s0 else None,
            "file": s0["file"] if s0 else None,
            "durationMs": s0["durationMs"] if s0 else None,
            "loop": s0["loop"] if s0 else None,
            "evidence": evidence,
        }
        if role:
            entry["role"] = role
        entry["playMode"] = ("single" if len(r["streams"]) <= 1 else
                             "layered" if r["seqType"] == 0 else "select")
        if len(r["streams"]) > 1:
            entry["variants"] = r["streams"]
        if s0 and s0["loopStartMs"] is not None:
            entry["loopStartMs"] = s0["loopStartMs"]
            entry["loopEndMs"] = s0["loopEndMs"]
        entries.append(entry)

    # ---- BGMAsset
    for row in gop("BGMAsset"):
        fn = row.get("_FileName", "")
        if not fn:
            continue
        kind = "bgm"
        ev = ("BGMAsset._key=%d _FileName=%s == ACB cue name (BGM sheet); "
              "PSG variant _PSGFileName=%r; _FadeoutDuration=%s _TimeToFadeout=%s "
              "_Volumes=%s (game->cue bridge: ghidra GetBGMResourcePath RVA 0x521F60 "
              "returns BGMStruct+0x58; loadQues RVA 0x8254C0 keys m_Sounds by CueName)"
              % (row["_key"], fn, row.get("_PSGFileName", ""),
                 row.get("_FadeoutDuration"), row.get("_TimeToFadeout"), row.get("_Volumes")))
        add("BGMAsset", row["_key"], row.get("_jlabel", ""), kind, fn, ev)

    # ---- MEAsset
    for row in gop("MEAsset"):
        fn = row.get("_FileName", "")
        if not fn:
            continue
        ev = ("MEAsset._key=%d _FileName=%s == ACB cue name (BGM sheet holds ME too); "
              "_Volume=%s (bridge: ghidra GetMEResourceFileName RVA 0x5223F0 returns "
              "MEStruct+0x58; PlayME RVA 0x519E10 pauses BGM 600 ms and ducks SE via "
              "PauseAllSE_ByME)" % (row["_key"], fn, row.get("_Volume")))
        add("MEAsset", row["_key"], row.get("_jlabel", ""), "me", fn, ev)

    # ---- SEAsset
    for row in gop("SEAsset"):
        fn = row.get("_FileName", "")
        if not fn:
            continue
        if fn.startswith("se_voice"):
            kind = "voice"
        elif fn.startswith("se_fs"):
            kind = "footstep"
        else:
            kind = "se"
        ev = ("SEAsset._key=%d _FileName=%s == ACB cue name (SE sheet); _Resident=%s "
              "(bridge: ghidra GetSEResourceFileName RVA 0x522660 returns SEStruct+0x58; "
              "SoundType VOICE exists in BOX.SoundType and se_voice_* cues are the player "
              "voice grunts)" % (row["_key"], fn, row.get("_Resident")))
        add("SEAsset", row["_key"], row.get("_jlabel", ""), kind, fn, ev)

    # ---- FootstepsAsset: six SE references per material
    se_rows = {r["_key"]: r for r in gop("SEAsset")}
    roles = ["_FootstepsSe", "_LandSe", "_BarefootFootstepsSe", "_BarefootLandSe",
             "_FootstepsSeBaby", "_LandSeBaby"]
    land_roles = {"_LandSe", "_BarefootLandSe", "_LandSeBaby"}
    for row in gop("FootstepsAsset"):
        if not row.get("_jlabel"):
            continue
        for role in roles:
            se_id = row.get(role, 0)
            if not se_id:
                continue
            se_row = se_rows.get(se_id)
            if se_row is None:
                unlinked.append(("FootstepsAsset", "%s.%s" % (row["_key"], role), "SE id %s" % se_id))
                continue
            kind = "footstep_land" if role in land_roles else "footstep"
            ev = ("FootstepsAsset._key=%d (%s) %s=%d -> SEAsset._key=%d _FileName=%s; "
                  "footstep trigger rule: material row selects six SE ids (walk, land, "
                  "barefoot x2, baby x2)" % (row["_key"], row.get("_jlabel"), role, se_id,
                                             se_id, se_row.get("_FileName")))
            add("FootstepsAsset", "%s.%s" % (row["_key"], role[1:]),
                "%s/%s" % (row.get("_jlabel", ""), role[1:]), kind,
                se_row.get("_FileName", ""), ev, role=role[1:])

    # ---- supplementary: stage BGM bindings
    stage_bgm = []
    for row in gop("StageBGMAsset"):
        binds = {}
        for col in ("_TownDaytimeBGM", "_TownNightBGM", "_FieldDaytimeBGM",
                    "_FieldNightBGM", "_TownLvMaxDaytimeBGM", "_TownLvMaxNightBGM"):
            bgm_id = row.get(col)
            fn = ""
            for r in gop("BGMAsset"):
                if r["_key"] == bgm_id:
                    fn = r.get("_FileName", "")
                    break
            res = resolve_name(fn) if fn else None
            binds[col] = {"bgmId": bgm_id, "cueName": fn or None,
                          "file": res["files"][0] if res and res["files"] else None}
        stage_bgm.append({"rowId": row["_key"], "name": row.get("_jlabel", ""), "bindings": binds})

    fades = [{"rowId": r["_key"], "name": r.get("_jlabel", ""),
              "fadeDuration": r.get("_FadeDuration"), "blankDuration": r.get("_BlankDuration")}
             for r in gop("SoundFadeoutTimeAsset") if r.get("_jlabel")]

    # ---- supplementary: every ACB cue
    cue_by_name = {}
    for bank, res in (("bgm", bgm_res), ("se", se_res)):
        for name, r in sorted(res.items()):
            rr = resolve_name(name)
            cue_by_name[name] = {
                "bank": bank,
                "kind": ("me" if name.startswith("ME_") else
                         "bgm" if name.startswith("BGM_") or name == "NO_BGM" else
                         "bgm" if name.startswith("PSG_") else
                         "voice" if name.startswith("se_voice") else
                         "footstep" if name.startswith("se_fs") else "se"),
                "cueId": r["cueId"],
                "streamIndex": rr["streams"][0]["streamIndex"] if rr and rr["streams"] else None,
                "file": rr["files"][0] if rr and rr["files"] else None,
                "durationMs": rr["streams"][0]["durationMs"] if rr and rr["streams"] else None,
                "loop": rr["streams"][0]["loop"] if rr and rr["streams"] else None,
                "nrw": r["nrw"],
                "seqType": r["seqType"],
                "playMode": ("single" if not rr or len(rr["streams"]) <= 1 else
                             "layered" if r["seqType"] == 0 else "select"),
                "variants": rr["streams"] if rr and len(rr["streams"]) > 1 else None,
            }

    # ---- coverage
    coverage = {}
    for e in entries:
        k = e["kind"]
        c = coverage.setdefault(k, {"rows": 0, "resolvedFile": 0, "resolvedSilence": 0})
        c["rows"] += 1
        if e["file"]:
            c["resolvedFile"] += 1
        else:
            c["resolvedSilence"] += 1
    acb_cov = {}
    for v in cue_by_name.values():
        k = v["kind"]
        c = acb_cov.setdefault(k, {"cues": 0, "withFile": 0})
        c["cues"] += 1
        if v["file"]:
            c["withFile"] += 1

    out = {
        "schema": "dqb-cue-map/1",
        "generatedBy": "pipeline/av/build_cue_map.py",
        "chain": ("table row (_FileName) == ACB cue name -> Cue[CueIndex] -> "
                  "Sequence[ReferenceIndex] -> Track -> TrackEvent (u16be synth at +5) -> "
                  "Synth -> ReferenceItems (type=1 -> waveform row) -> Waveform "
                  "-> StreamAwbId(bgm)/MemoryAwbId(se) -> stream index -> opus file"),
        "evidence": {
            "tableIdToCueName": ("BOX.SoundController$$GetBGMResourcePath RVA 0x521F60 / "
                                 "GetPSGResourcePath 0x522590 / GetMEResourceFileName 0x5223F0 / "
                                 "GetSEResourceFileName 0x522660 return asset row +0x58 (_FileName); "
                                 "SoundController.Implement$$PlayBGM/PlaySE/PlayME RVAs 0x519910/"
                                 "0x51A250/0x519E10 pass that string to BOX.DQB1.SoundManager.Play"),
            "cueNameToCueId": ("BOX.SoundManager$$loadQues RVA 0x8254C0 + SoundQueData$$CreateAllQues "
                               "RVA 0x8286F0: CriAtomExAcb.GetCueInfoList -> SoundQueData{CueName, CueID}; "
                               "m_Ques/m_Sounds keyed by CueName (recordID)"),
            "cueToStream": ("ACB nested tables (pipeline/out/av/acb/*.json): Cue -> Sequence -> Track -> "
                            "TrackEvent command 07 d0 04 00 02 <u16be synth at +5> 00 00 00 -> "
                            "Synth.ReferenceItems -> Waveform.StreamAwbId/MemoryAwbId; stream ids are "
                            "the AFS2 indices of pipeline/out/av/audio/_index.json"),
            "validation": ("841/841 resolved wave refs (61 BGM + 780 SE): HCA NumSamples/Rate "
                           "matches manifest durationMs within 134 ms (Opus encode slop); all 60 BGM "
                           "and all 642 SE AFS2 streams are reachable from ACB cues (60/60, 642/642); "
                           "NO_BGM resolves to zero waves (silence); ME durations 1.7-21.3 s, "
                           "BGM 34-317 s; 692/696 SE cues match ACB NumRelatedWaveforms "
                           "(the 4 exceptions are layered cues that play two tracks onto one wave). "
                           "NOTE: the TrackEvent synth index is u16be at command bytes +5 (07 d0 04 00 "
                           "02 <hi> <lo> 00 00 00); an earlier +6 LE read silently wrapped synths >=256 "
                           "and mis-bound 440 SE cues (256/642 streams)."),
        },
        "loopSemantics": ("Waveform.LoopFlag=2 -> loop region [LoopStart, LoopEnd] samples "
                          "(WaveformExtensionData; LoopEnd == NumSamples in every row) -> loop=true; "
                          "LoopFlag=1 -> no wave-carried loop points -> loop=false; whole-clip repeat "
                          "is a playback-level policy (BOX.SoundConstData.Loop), hinted by *_loop cue names"),
        "playModes": ("Sequence.Type 0 = play every track at once (layered; matches ACB "
                      "NumRelatedWaveforms=1 on the 5 two-wave cues), Type 1/2/3 = select one of N "
                      "tracks per play (variants; NumRelatedWaveforms == N on 692/696 SE cues)"),
        "entries": entries,
        "coverage": coverage,
        "stageBgmBindings": stage_bgm,
        "fadeProfiles": fades,
        "cueByName": cue_by_name,
        "acbCoverage": acb_cov,
        "unlinked": unlinked,
    }

    path = os.path.join(AV, "cue_map.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print("wrote %s (%d entries, %d cueByName, %d unlinked)"
          % (path, len(entries), len(cue_by_name), len(unlinked)))

    print("\nper-kind coverage (table rows):")
    print("  %-10s %6s %10s %10s" % ("kind", "rows", "withFile", "silence/no-wave"))
    for k in sorted(coverage):
        c = coverage[k]
        print("  %-10s %6d %10d %10d" % (k, c["rows"], c["resolvedFile"], c["resolvedSilence"]))
    print("per-kind coverage (all ACB cues):")
    print("  %-10s %6s %10s" % ("kind", "cues", "withFile"))
    for k in sorted(acb_cov):
        c = acb_cov[k]
        print("  %-10s %6d %10d" % (k, c["cues"], c["withFile"]))
    if unlinked:
        print("unlinked rows:")
        for u in unlinked:
            print("   %s" % (u,))

    # duplicate-file note: which files serve >1 entry
    from collections import Counter
    cnt = Counter(e["file"] for e in entries if e["file"])
    shared = {f: n for f, n in cnt.items() if n > 1}
    print("files referenced by >1 table entry: %d (e.g. %s)"
          % (len(shared), list(shared.items())[:5]))


if __name__ == "__main__":
    main()
