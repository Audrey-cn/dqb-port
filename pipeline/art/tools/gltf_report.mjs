#!/usr/bin/env node
/**
 * glTF report + Khronos validation for the ART pipeline.
 *
 * usage: node pipeline/art/tools/gltf_report.mjs [--quiet] <file.glb|file.gltf> [...]
 *
 * Uses the locally installed Khronos validator (pipeline/.tools/gltf-validator, gitignored).
 * Exit code 1 when any file has validator ERRORS or cannot be parsed.
 */
import { createRequire } from "node:module";
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..", "..");
const require = createRequire(resolve(repo, "pipeline/.tools/gltf-validator/package.json"));
const validator = require("gltf-validator");

const args = process.argv.slice(2);
const quiet = args.includes("--quiet");
const files = args.filter((a) => !a.startsWith("--"));
if (!files.length) {
  console.error("usage: node pipeline/art/tools/gltf_report.mjs [--quiet] <file.glb> [...]");
  process.exit(2);
}

function readGlbJson(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB (bad magic)");
  const version = buf.readUInt32LE(4);
  let off = 12;
  let json = null;
  let binBytes = 0;
  let jsonBytes = 0;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32LE(off);
    const type = buf.readUInt32LE(off + 4);
    const chunk = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) {
      jsonBytes = len;
      json = JSON.parse(chunk.toString("utf8"));
    } else if (type === 0x004e4942) {
      binBytes = len;
    }
    off += 8 + len;
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { version, json, binBytes, jsonBytes };
}

function count(arr) {
  return Array.isArray(arr) ? arr.length : 0;
}

let failed = 0;
for (const f of files) {
  const path = resolve(f);
  try {
    const buf = readFileSync(path);
    const isGlb = path.toLowerCase().endsWith(".glb");
    let json;
    if (isGlb) {
      json = readGlbJson(buf).json;
    } else {
      json = JSON.parse(buf.toString("utf8"));
    }
    const report = validator.validateBytes(new Uint8Array(buf), isGlb ? { uri: "model.glb" } : { uri: "model.gltf", externalResourceFunction: () => Promise.resolve(new Uint8Array()) });
    report.then((r) => {
      const j = r.issues;
      const channels = (json.animations || []).reduce((n, a) => n + count(a.channels), 0);
      const joints = Math.max(0, ...(json.skins || []).map((s) => count(s.joints)));
      const verts = Math.max(0, ...(json.meshes || []).flatMap((m) => m.primitives.map((p) => {
        const a = json.accessors[p.attributes.POSITION];
        return a ? a.count : 0;
      })));
      const tris = (json.meshes || []).reduce((n, m) => n + m.primitives.reduce((k, p) => {
        if (p.indices === undefined) return k + (json.accessors[p.attributes.POSITION]?.count || 0) / 3;
        return k + (json.accessors[p.indices]?.count || 0) / 3;
      }, 0), 0);
      const out = {
        file: path.replace(repo + "/", ""),
        bytes: buf.length,
        gltfVersion: json.asset?.version,
        generator: json.asset?.generator,
        scenes: count(json.scenes),
        nodes: count(json.nodes),
        meshes: count(json.meshes),
        primitives: (json.meshes || []).reduce((n, m) => n + count(m.primitives), 0),
        maxVerticesInOnePrimitive: verts,
        triangles: tris,
        skins: count(json.skins),
        jointsInLargestSkin: joints,
        materials: count(json.materials),
        textures: count(json.textures),
        images: count(json.images),
        animations: count(json.animations),
        animationChannels: channels,
        accessors: count(json.accessors),
        bufferViews: count(json.bufferViews),
        validator: { version: r.validatorVersion, errors: j.numErrors, warnings: j.numWarnings, hints: j.numHints, infos: j.numInfos },
        issues: {},
      };
      for (const msg of j.messages) {
        if (msg.severity <= 1 || (!quiet && msg.severity === 2)) {
          const key = `${msg.severity}:${msg.code}`;
          if (!out.issues[key]) out.issues[key] = { severity: msg.severity, code: msg.code, count: 0, sample: `${msg.pointer}: ${msg.message}`.slice(0, 300) };
          out.issues[key].count++;
        }
      }
      console.log(JSON.stringify(out));
      if (j.numErrors > 0) failed++;
      if (failed && !quiet) process.exitCode = 1;
    }).catch((e) => {
      console.log(JSON.stringify({ file: path, error: String(e) }));
      process.exitCode = 1;
    });
  } catch (e) {
    console.log(JSON.stringify({ file: path, error: String(e) }));
    process.exitCode = 1;
  }
}
