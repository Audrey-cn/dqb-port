import {
  AmbientLight,
  AnimationMixer,
  Color,
  DirectionalLight,
  Fog,
  GridHelper,
  LoopRepeat,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
} from 'three/webgpu';
import type { AnimationAction, AnimationClip } from 'three/webgpu';
import type { AssetRegistry } from '../assets/registry';
import type { ModelAsset } from '../assets/types';
import { FixedStepLoop } from '../core/loop';
import type { RendererHandle } from '../render/renderer';
import { describeBackend } from '../render/renderer';
import type { StatsOverlay } from '../render/overlay';

/** ?demo=character — real GLB characters on a grid, animated by AnimationMixer. */

const SKY_COLOR = 0x10151c;
const HINT =
  '?demo=character · real GLBs: hero human c001/e001 + monster m001/e001 · ' +
  'AnimationMixer loops an original clip · overlay shows clip time · ?webgl=1 forces WebGL2 · ' +
  '&static=1 shows the bind pose · &clip=<name> selects a clip';

interface DemoUnit {
  label: string;
  mixer: AnimationMixer;
  action: AnimationAction;
  clip: AnimationClip;
  loops: number;
}

export interface CharacterDemoOptions {
  overlay: StatsOverlay;
  registry: AssetRegistry;
  runtime: RendererHandle;
}

export async function runCharacterDemo(options: CharacterDemoOptions): Promise<void> {
  const { overlay, registry, runtime } = options;

  const params = new URLSearchParams(window.location.search);
  const staticPose = params.get('static') === '1';
  const requestedClip = params.get('clip');

  const onError = (event: ErrorEvent): void => {
    overlay.showError(`Runtime error: ${event.message}`);
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    overlay.showError(`Unhandled rejection: ${String(event.reason)}`);
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  const scene = new Scene();
  scene.background = new Color(SKY_COLOR);
  scene.fog = new Fog(SKY_COLOR, 18, 60);

  const ambient = new AmbientLight(0xffffff, 0.75);
  const sun = new DirectionalLight(0xffffff, 1.5);
  sun.position.set(4, 9, 6);
  scene.add(ambient, sun);

  // Floor: a dark plane plus grid so the characters have a visible ground.
  const floor = new Mesh(new PlaneGeometry(30, 30), new MeshBasicMaterial({ color: 0x1c222b }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.01;
  floor.name = 'demo-floor';
  scene.add(floor);
  const grid = new GridHelper(30, 30, 0x4a5a6a, 0x2a343e);
  grid.position.y = 0.005;
  grid.name = 'demo-grid';
  scene.add(grid);

  const camera = new PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(0, 2.2, 5.5);
  camera.lookAt(0, 0.9, 0);
  camera.rotation.order = 'YXZ';

  overlay.setLoading(0.5, 'real character GLBs');

  const [hero, monster] = await Promise.all([
    registry.model('character:hero_c001'),
    registry.model('character:monster_m001'),
  ]);

  const units: DemoUnit[] = [];
  const addUnit = (model: ModelAsset, label: string, x: number, faceCamera: boolean): void => {
    const clips = model.animations as AnimationClip[];
    if (clips.length === 0) throw new Error(`${label}: GLB contains no animation clips`);
    const clip = pickClip(clips, requestedClip);
    const mixer = new AnimationMixer(model.scene);
    const action = mixer.clipAction(clip);
    if (staticPose) {
      action.enabled = false;
    } else {
      action.setLoop(LoopRepeat, Infinity);
      action.play();
      mixer.update(0);
    }

    model.scene.position.set(x, 0, 0);
    // contract/art: GLB applies Unity Z mirroring, so a Unity-forward character
    // faces -Z after export; rotate 180° so both face the camera at +Z.
    if (faceCamera) model.scene.rotation.y = Math.PI;
    model.scene.name = label;
    scene.add(model.scene);

    units.push({ label, mixer, action, clip, loops: 0 });
  };

  addUnit(hero, 'hero c001', -1.8, true);
  addUnit(monster, 'monster m001', 1.8, true);

  overlay.hideLoading();
  overlay.setHint(HINT);

  let needResize = false;
  const onResize = (): void => {
    needResize = true;
  };
  window.addEventListener('resize', onResize);

  let lastClipTime = units.map((unit) => unit.action.time);
  let fps = 60;
  let frameMs = 16.7;

  // Debug probe: proves the render loop runs and the mixer advances even when
  // the throttled stats overlay is hard to read programmatically.
  const probe = document.createElement('div');
  probe.id = 'demo-probe';
  probe.style.cssText =
    'position:fixed;right:8px;bottom:52px;color:#9fe;font:12px ui-monospace,monospace;' +
    'background:rgba(0,0,0,.6);padding:4px 6px;z-index:5;white-space:pre';
  document.body.appendChild(probe);
  let frames = 0;
  let dtSum = 0;

  const loop = new FixedStepLoop(
    {
      update: () => {
        // Animation is presentation, so it advances in the render call below.
      },
      render: (alpha, frameDt) => {
        try {
          void alpha;
          if (needResize) {
            needResize = false;
            camera.aspect = window.innerWidth / window.innerHeight;
            camera.updateProjectionMatrix();
          }

          for (let i = 0; i < units.length; i++) {
            const unit = units[i];
            unit.mixer.update(frameDt);
            if (unit.action.time < lastClipTime[i]) unit.loops += 1;
            lastClipTime[i] = unit.action.time;
          }

          runtime.renderer.render(scene, camera);
        } catch (error) {
          const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
          overlay.showError(`Character demo render failed\n\n${message}`);
          console.error(error);
          throw error;
        }

        frames += 1;
        dtSum += frameDt;
        probe.textContent =
          `frames ${frames}  dt ${dtSum.toFixed(3)}s\n` +
          units
            .map((unit) => `${unit.label} t=${unit.action.time.toFixed(3)} mixer=${unit.mixer.time.toFixed(3)}`)
            .join('\n');

        const instantFps = frameDt > 0 ? 1 / frameDt : 0;
        fps = fps * 0.9 + instantFps * 0.1;
        frameMs = frameMs * 0.9 + frameDt * 1000 * 0.1;

        if (overlay.isDue()) {
          const info = runtime.renderer.info.render;
          const demoLine = units
            .map(
              (unit) =>
                `${unit.label}: ${unit.clip.name} ${unit.action.time.toFixed(2)}/${unit.clip.duration.toFixed(2)}s` +
                ` loop ${unit.loops}`,
            )
            .join('  ·  ');
          overlay.update({
            backend: describeBackend(runtime),
            fps,
            frameMs,
            drawCalls: info.drawCalls,
            triangles: info.triangles,
            loadedChunks: 0,
            meshedChunks: 0,
            queuedJobs: 0,
            activeJobs: 0,
            lastMeshMs: 0,
            mode: staticPose ? 'demo static' : 'demo',
            position: `mixer t ${units[0]?.mixer.time.toFixed(2) ?? '0'} s`,
            clock: 'animation',
            assets: `clips ${units.map((unit) => unit.clip.name).join(' + ')}`,
            meshError: null,
            demo: demoLine,
          });
        }
      },
    },
    { simulationHz: 60 },
  );

  loop.start();

  window.addEventListener('beforeunload', () => {
    loop.dispose();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    for (const unit of units) unit.mixer.stopAllAction();
    registry.dispose();
    runtime.dispose();
  });
}

function pickClip(clips: AnimationClip[], requested: string | null): AnimationClip {
  if (requested !== null) {
    const exact = clips.find((clip) => clip.name === requested);
    if (exact !== undefined) return exact;
  }
  const preferred = clips.find((clip) => clip.name === 'cbbm_id0');
  if (preferred !== undefined) return preferred;
  const walk = clips.find((clip) => /walk|run/i.test(clip.name));
  return walk ?? clips[0];
}
