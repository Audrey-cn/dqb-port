import { gzipSync } from 'node:zlib';
import { writeFileSync, createReadStream, existsSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Connect, type Plugin } from 'vite';

// Local dev/preview only. The opening stays outside public/ and dist/.
const movie = join(process.cwd(), '../pipeline/out/av/video/680c9cb3.mp4');
const opening: Connect.NextHandleFunction = (request, response, next) => {
  if (request.url !== '/opening.mp4' || !existsSync(movie)) return next();
  const size = statSync(movie).size;
  const range = request.headers.range;
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  const start = !match ? 0 : match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  response.setHeader('Accept-Ranges', 'bytes');
  if ((range && !match) || start > end) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + size });
    response.end();
    return;
  }
  response.setHeader('Content-Type', 'video/mp4');
  response.setHeader('Content-Length', end - start + 1);
  if (match) {
    response.statusCode = 206;
    response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  if (request.method === 'HEAD') return void response.end();
  const stream = createReadStream(movie, { start, end });
  response.on('close', () => stream.destroy());
  stream.on('error', () => response.destroy());
  stream.pipe(response);
};

/**
 * Wave-8: `public/assets/real/` still contains un-referenced leftovers from
 * earlier syncs (the task forbids deleting them from source). Vite copies the
 * whole publicDir into dist, so the build would keep shipping those files.
 * This post-build hook prunes dist/assets/real to exactly the manifest paths
 * (plus world header sidecars, which QA/tests read directly) and leaves the
 * fixture assets untouched. Source files are never touched.
 */
export function readCuratedManifest(path: string): { path: string; kind?: string; meta?: { header?: string } }[] {
  try {
    const entries: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!Array.isArray(entries) || entries.length === 0 || entries.some(entry =>
      !entry || typeof entry.path !== 'string' || !entry.path.startsWith('real/'))) {
      throw new Error('expected a non-empty list of real asset entries');
    }
    return entries;
  } catch (error) {
    throw new Error(`DQB production build: invalid curated asset manifest (${path})`, { cause: error });
  }
}

function shipOnlyCuratedRealAssets(): Plugin {
  let target='dist';
  let manifest: ReturnType<typeof readCuratedManifest> | null = null;
  return {
    configResolved(config) {target=config.build.outDir;},
    name: 'ship-only-curated-real-assets',
    apply: 'build',
    buildStart() { manifest = readCuratedManifest(join('public', 'assets', 'real', 'manifest.json')); },
    closeBundle() {
      if (manifest === null) return;
      const outReal = join(target, 'assets', 'real');
      const allowed = new Set<string>(['manifest.json']);
      for (const entry of manifest) {
        allowed.add(entry.path.replace(/^real\//, ''));
        const header = entry.meta?.header;
        if (typeof header === 'string') allowed.add(header.replace(/^real\//, ''));
      }

      const prune = (dir: string): void => {
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch {
          return;
        }
        for (const name of names) {
          const path = join(dir, name);
          if (statSync(path).isDirectory()) {
            prune(path);
            if (readdirSync(path).length === 0) rmdirSync(path);
            continue;
          }
          const key = relative(outReal, path).split('\\').join('/');
          if (!allowed.has(key)) unlinkSync(path);
        }
      };
      prune(outReal);
      // Production uses the compressed catalog. Always derive it from the
      // actual build so repeated UI-only syncs cannot leave stale paths.
      const file = join(outReal, 'manifest.json');
      writeFileSync(file + '.gz', gzipSync(readFileSync(file), {level:9}));
    },
  };
}

// The runtime is a single-page app; fixtures live in public/assets and are
// served as-is. Workers use the ESM form that Vite understands natively, and
// three addons are plain ESM.
export default defineConfig({
  plugins: [shipOnlyCuratedRealAssets(), {
    name: 'private-opening',
    configureServer(server) { server.middlewares.use(opening); },
    configurePreviewServer(server) { server.middlewares.use(opening); },
  }],
  define: {
    'import.meta.env.VITE_LOCAL_MOVIE': JSON.stringify(existsSync(movie) ? '1' : '0'),
    // DQB_AUDIO_PROFILE 透传（docs/13 §5.3）：sync-real-assets.mjs 按该 profile 决定
    // manifest 是否打包 .m4a AAC 镜像。v2.3 起默认档 = opus-only（用户 2026-12-14
    // 拍板为默认发布档）；iOS Safari 不解 Ogg Opus（contract/av/PLAYBACK.md §9），
    // iOS 可用构建必须显式 DQB_AUDIO_PROFILE=dual（sync 与 build 同 profile）。
    'import.meta.env.VITE_AUDIO_PROFILE': JSON.stringify(process.env.DQB_AUDIO_PROFILE ?? 'opus-only'),
  },
  build: {
    target: 'es2022',
    // Keep three/webgpu and other node_modules out of the app entry so the
    // first screen parses a small main bundle and the renderer vendor stays
    // cacheable across reloads. Deterministic names also let the QA freshness
    // guard compare the served index-*.js with dist.
    rolldownOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules')) return 'vendor';
        },
      },
    },
    // three/webgpu is one unavoidable vendor chunk (~900 kB). App code is
    // split into game/render/ui/world below; raise the advisory limit just
    // above the vendor chunk so a real app regression still warns.
    chunkSizeWarningLimit: 950,
  },
  server: {
    // host:true makes the dev server reachable from a phone on the same LAN.
    // WebGPU has a secure-context requirement, so on plain-HTTP LAN URLs the
    // renderer will (truthfully) fall back to WebGL2.
    host: true,
    port: 5173,
    fs: {
      // DEV ONLY: expose the extracted canonical opening movie so QA can pass
      // ?video=/@fs/<abs>/pipeline/out/av/video/<file>. It is never copied
      // into real/ or dist; production sets VITE_OPENING_VIDEO_URL to a
      // Range-capable streaming URL instead.
      allow: ['.', '../pipeline/out/av/video'],
    },
  },
  worker: {
    format: 'es',
  },
});
