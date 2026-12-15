// Stage 4B 小样门禁（浏览器侧）：把 `pipeline/out/web-opt/samples/` 的 3 个压缩 GLB
// 交给 three.js r187 `GLTFLoader`，在 headless Edge 上分别用 WebGL2 与 WebGPU 渲染，
// 断言「渲染非黑 + 零报错 + glTF 可解析」。
//
// 只读 `engine/node_modules/three`；只写 `pipeline/out/web-opt/samples/`。
// headless only（`headless: true`），不开前台窗口，跑完自动关浏览器进程。
//
// 用法：
//   DQB_CHROME="/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
//     node pipeline/tools/webopt_gate.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(process.env.DQB_PLAYWRIGHT ?? '/tmp/dqb-cold/package.json')('playwright');
// 注意：import.meta.url 的 pathname 是百分号编码的（仓库名含中文），必须走 fileURLToPath
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SAMPLES = join(REPO, 'pipeline/out/web-opt/samples');
const THREE = join(REPO, 'engine/node_modules/three');
const EXECUTABLE = process.env.DQB_CHROME ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.glb': 'model/gltf-binary',
  '.gz': 'application/gzip', '.json': 'application/json', '.png': 'image/png',
  '.webp': 'image/webp',
};

// samples/ 里是裸文件名；原件按 engine/public/assets/real/<rel> 存放
const MODELS = [
  { file: 'human_c001_e001_e001.glb', rel: 'characters/human_c001_e001_e001.glb' },
  { file: 'monster_m508_e001.glb.gz', rel: 'characters/monster_m508_e001.glb.gz' },
  { file: 'body_96.glb', rel: 'equipment/body_96.glb' },
];
const m2f = (n) => n.replace(/[^a-z0-9]+/gi, '_');

const pageHtml = (backend) => `<!doctype html>
<meta charset="utf-8">
<title>webopt gate ${backend}</title>
<style>html,body{margin:0;background:#202020}canvas{display:block;width:256px;height:256px}</style>
<canvas id="c" width="256" height="256"></canvas>
<script type="importmap">
{
  "imports": {
    "three": "/three/build/${backend === 'webgpu' ? 'three.webgpu.js' : 'three.module.js'}",
    "three/tsl": "/three/build/three.tsl.js",
    "three/addons/": "/three/examples/jsm/"
  }
}
</script>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const results = { backend: ${JSON.stringify(backend)}, models: [], errors: [] };
window.__gate = results;

async function gunzip(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0x1f && b[1] === 0x8b) {
    const stream = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return b;
}

async function renderOne(name, bytes) {
  const canvas = document.getElementById('c');
  let renderer;
  if (${JSON.stringify(backend)} === 'webgpu') {
    renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: false });
    await renderer.init();
  } else {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
  }
  renderer.setSize(256, 256, false);
  renderer.setClearColor(0x202020, 1);

  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const scene = new THREE.Scene();
  scene.add(gltf.scene);

  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z, 0.001);
  const cam = new THREE.PerspectiveCamera(45, 1, 0.01, radius * 100);
  cam.position.set(center.x + radius * 1.6, center.y + radius * 1.1, center.z + radius * 1.6);
  cam.lookAt(center);

  scene.add(new THREE.AmbientLight(0xffffff, 1.1));
  const dir = new THREE.DirectionalLight(0xffffff, 1.6);
  dir.position.set(radius * 3, radius * 4, radius * 5);
  scene.add(dir);

  // 渲染 + 立刻读回像素。**不能插 rAF**：WebGPU canvas 在帧 present 后
  // drawImage 会读到全黑；WebGL 靠 preserveDrawingBuffer:true 保住绘制缓冲。
  if (${JSON.stringify(backend)} === 'webgpu') await renderer.renderAsync(scene, cam);
  else renderer.render(scene, cam);

  const read = document.createElement('canvas');
  read.width = 256; read.height = 256;
  const ctx = read.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, 256, 256);
  let data = ctx.getImageData(0, 0, 256, 256).data;

  let readback = 'canvas-drawImage';
  let sumAll = 0;
  for (let i = 0; i < data.length; i += 4) sumAll += data[i] + data[i + 1] + data[i + 2];
  if (sumAll === 0 && typeof renderer.readRenderTargetPixelsAsync === 'function') {
    // WebGPU 兜底：readRenderTargetPixelsAsync（同步版 readRenderTargetPixels 在
    // WebGPURenderer 上不存在）
    const rt = new THREE.RenderTarget(256, 256);
    renderer.setRenderTarget(rt);
    await renderer.renderAsync(scene, cam);
    renderer.setRenderTarget(null);
    const buf = new Uint8Array(256 * 256 * 4);
    await renderer.readRenderTargetPixelsAsync(rt, 0, 0, 256, 256, buf);
    data = buf;
    readback = 'readRenderTargetPixelsAsync';
    const img = ctx.createImageData(256, 256);
    for (let y = 0; y < 256; y++) {
      const src = (255 - y) * 256 * 4;
      img.data.set(data.subarray(src, src + 256 * 4), y * 256 * 4);
    }
    ctx.putImageData(img, 0, 0);
    rt.dispose?.();
  }

  let nonDark = 0, sum = 0, minL = 255, maxL = 0;
  const buckets = new Set();
  for (let i = 0; i < data.length; i += 4) {
    const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
    sum += l;
    if (l > 24) nonDark++;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
    buckets.add(((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4));
  }
  const total = data.length / 4;
  const shot = read.toDataURL('image/png');
  renderer.dispose?.();
  return {
    name,
    parsed: true,
    readback,
    nodes: gltf.scene.children.length,
    animations: gltf.animations.length,
    materials: (gltf.parser?.json?.materials ?? []).length,
    images: (gltf.parser?.json?.images ?? []).length,
    extensionsUsed: gltf.parser?.json?.extensionsUsed ?? [],
    extensionsRequired: gltf.parser?.json?.extensionsRequired ?? [],
    nonDarkPixels: nonDark,
    totalPixels: total,
    nonDarkRatio: +(nonDark / total).toFixed(4),
    meanLuma: +(sum / total).toFixed(2),
    minLuma: +minL.toFixed(1),
    maxLuma: +maxL.toFixed(1),
    distinctColorBuckets: buckets.size,
    screenshotPng: shot,
  };
}

window.__run = async (name, prefix = '/samples/') => {
  try {
    const resp = await fetch(prefix + name);
    if (!resp.ok) throw new Error('HTTP ' + resp.status + ' ' + name);
    const bytes = await gunzip(await resp.arrayBuffer());
    const r = await renderOne(name, bytes);
    results.models.push(r);
  } catch (e) {
    results.models.push({ name, parsed: false, error: String(e && e.stack || e) });
    results.errors.push(String(e && e.message || e));
  }
  return results;
};
window.__ready = true;
</script>`;

function startServer() {
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let file = null;
    if (url === '/' || url.startsWith('/?')) file = join(SAMPLES, '_gate.html');
    else if (url.startsWith('/samples/')) file = join(SAMPLES, url.slice('/samples/'.length));
    else if (url.startsWith('/orig/')) file = join(REPO, 'engine/public/assets/real', url.slice('/orig/'.length));
    else if (url.startsWith('/three/')) file = join(THREE, url.slice('/three/'.length));
    if (url === '/favicon.ico') { res.writeHead(204).end(); return; }
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

async function run() {
  mkdirSync(SAMPLES, { recursive: true });
  const missing = MODELS.map((m) => m.file).filter((m) => !existsSync(join(SAMPLES, m)));
  if (missing.length) {
    writeFileSync(join(SAMPLES, 'gate-browser.json'), JSON.stringify({
      passed: false, at: new Date().toISOString(), fatal: 'missing samples: ' + missing.join(', '),
    }, null, 2));
    console.error('missing samples:', missing);
    process.exit(3);
  }

  const server = await startServer();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/`;
  const consoleErrors = [];
  const out = {
    at: new Date().toISOString(),
    executable: EXECUTABLE,
    three: JSON.parse(readFileSync(join(THREE, 'package.json'), 'utf8')).version,
    base: 'http://127.0.0.1:<ephemeral>/',
    backends: {},
    passed: false,
  };

  const browser = await chromium.launch({
    headless: true,
    executablePath: EXECUTABLE,
    args: [
      '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
      '--enable-unsafe-webgpu', '--enable-features=Vulkan,UseSkiaRenderer',
      '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });

  try {
    for (const backend of ['webgl2', 'webgpu']) {
      const ctx = await browser.newContext({ viewport: { width: 420, height: 420 } });
      const page = await ctx.newPage();
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`[${backend}] ${m.text()}`); });
      page.on('pageerror', (e) => consoleErrors.push(`[${backend}] pageerror: ${e.message}`));
      writeFileSync(join(SAMPLES, '_gate.html'), pageHtml(backend));
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction('window.__ready === true', { timeout: 20000 });

      const backendOut = { models: [], webgpuAvailable: null };
      if (backend === 'webgpu') {
        backendOut.webgpuAvailable = await page.evaluate(() => !!navigator.gpu);
      }
      const all = [
        ...MODELS.map((m) => ({ key: m.file, name: m.file, fetchName: m.file, kind: 'compressed' })),
        ...MODELS.map((m) => ({ key: m.file, name: m.file, fetchName: m.rel, kind: 'original' })),
      ];
      for (const item of all) {
        const prefix = item.kind === 'original' ? '/orig/' : '/samples/';
        const r = await page.evaluate(([n, pfx]) => window.__run(n, pfx), [item.fetchName, prefix]);
        const last = r.models[r.models.length - 1];
        last.kind = item.kind;
        last.name = item.key;
        if (last?.screenshotPng) {
          const png = Buffer.from(last.screenshotPng.split(',')[1], 'base64');
          writeFileSync(join(SAMPLES, `gate-${backend}-${item.kind}-${m2f(item.key)}.png`), png);
          delete last.screenshotPng;
        }
        backendOut.models.push(last);
      }
      out.backends[backend] = backendOut;
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
    try { writeFileSync(join(SAMPLES, '_gate.html'), ''); } catch { /* keep */ }
  }

  // 判定：每个 backend 每个模型都要 parsed + 非黑（nonDarkRatio > 0.10）+ 有色彩层次
  const failures = [];
  for (const [backend, b] of Object.entries(out.backends)) {
    if (backend === 'webgpu' && b.webgpuAvailable === false) {
      failures.push('webgpu: navigator.gpu unavailable in headless Edge');
    }
    const byName = new Map();
    for (const m of b.models) {
      const key = `${m.kind}/${m.name}`;
      if (!m.parsed) { failures.push(`${backend}/${key}: parse failed ${m.error}`); continue; }
      if (!(m.nonDarkRatio > 0.1)) failures.push(`${backend}/${key}: nonDarkRatio ${m.nonDarkRatio} <= 0.10`);
      if (!(m.distinctColorBuckets > 8)) failures.push(`${backend}/${key}: flat render (${m.distinctColorBuckets} color buckets)`);
      byName.set(key, m);
    }
    // 压缩件 vs 原件渲染对照：非黑比例差 < 0.05，色彩层次数比 > 0.5
    for (const name of MODELS.map((m) => m.file)) {
      const c = byName.get(`compressed/${name}`), o = byName.get(`original/${name}`);
      if (!c || !o) continue;
      const d = Math.abs(c.nonDarkRatio - o.nonDarkRatio);
      const ratio = c.distinctColorBuckets / Math.max(o.distinctColorBuckets, 1);
      if (d > 0.05) failures.push(`${backend}/${name}: nonDarkRatio drift ${d.toFixed(4)} > 0.05 vs original`);
      if (ratio < 0.5) failures.push(`${backend}/${name}: color buckets ${c.distinctColorBuckets} < 50% of original ${o.distinctColorBuckets}`);
      c.vsOriginal = { nonDarkRatioDiff: +d.toFixed(4), colorBucketRatio: +ratio.toFixed(3) };
    }
  }
  out.consoleErrors = consoleErrors;
  if (consoleErrors.length) failures.push(`${consoleErrors.length} console errors`);
  out.failures = failures;
  out.passed = failures.length === 0;

  writeFileSync(join(SAMPLES, 'gate-browser.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({
    passed: out.passed, three: out.three, failures,
    webgl2: out.backends.webgl2?.models.map((m) => `${m.name}: nonDark=${m.nonDarkRatio} buckets=${m.distinctColorBuckets} luma=${m.meanLuma}`),
    webgpu: out.backends.webgpu?.models.map((m) => `${m.name}: nonDark=${m.nonDarkRatio} buckets=${m.distinctColorBuckets} luma=${m.meanLuma}`),
  }, null, 2));
  process.exit(out.passed ? 0 : 2);
}

run().catch((e) => {
  writeFileSync(join(SAMPLES, 'gate-browser.json'), JSON.stringify({ passed: false, fatal: String(e && e.stack || e) }, null, 2));
  console.error(e);
  process.exit(1);
});
