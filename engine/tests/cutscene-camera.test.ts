import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCutScenes } from '../src/game/cutscene';
import { cameraCell } from '../src/render/cutscene-stage';
import { cameraProgress, CinematicCamera } from '../src/render/cutscene-camera';
import type { CameraOp, CameraShot } from '../src/game/scene';

function shot(overrides: Partial<CameraShot> = {}): CameraShot {
  return {
    row: 1,
    label: null,
    lookAtBlockPos: { x: 0, y: 0, z: 0 },
    angle: { x: 340, y: 335, z: 10 },
    move: { x: 0, y: 0, z: 0 },
    distance: 30,
    seconds: 3,
    ...overrides,
  };
}

function op(command: number, commandName: string, arg0: number, duration: number, actor = 0): CameraOp {
  return { row: 1, command, commandName, arg0, arg1: 0, arg2: 0, duration, actor };
}

describe('CinematicCamera (StageStartEvent cuts)', () => {
  it('places the eye at distance from the anchor and looks along the exported angle', () => {
    const camera = new CinematicCamera();
    camera.setAnchor({ x: 10, y: 5, z: 20 });
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playShots([shot()]);
    expect(camera.active).toBe(true);
    expect(camera.busy).toBe(true);
    camera.update(0.8); // past the 0.7 s lead-in
    const pose = camera.pose;
    const distance = Math.hypot(pose.x - 10, pose.y - 5, pose.z - 20);
    expect(distance).toBeCloseTo(30, 3);
    // Unity's -340° X rotation looks 20° down. Three cameras face -Z.
    expect(pose.pitch).toBeCloseTo((-20 * Math.PI) / 180, 5);
    expect(pose.yaw).toBeCloseTo((-25 * Math.PI) / 180, 5);
    expect(pose.y).toBeGreaterThan(5);
  });

  it('visits the three shots once and releases busy at index 2', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playShots([shot({ row: 1 }), shot({ row: 2 }), shot({ row: 3 })]);
    camera.update(8.99);
    expect(camera.busy).toBe(true);
    camera.update(0.01);
    expect(camera.busy).toBe(false);
    expect(camera.active).toBe(true); // holds the last pose until the scene ends
    expect(camera.pose.y).toBeCloseTo(30 * Math.sin(20 * Math.PI / 180));
    expect(camera.pose.yaw).toBeCloseTo(-25 * Math.PI / 180);
  });

  it('holds behind the curtain and uses the original time curves for the shot and final pan', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playShots([shot({ revealSeconds: 1, move: { x: -40, y: 0, z: 0 } })]);
    const start = camera.pose;
    camera.update(1);
    expect(camera.pose).toEqual(start);
    camera.update(1);
    expect(camera.pose.x - start.x).toBeCloseTo(-0.4);
    camera.update(2);
    expect(camera.pose.x - start.x).toBeCloseTo(-3.6);
    expect(camera.busy).toBe(false);
    const destination = camera.pose;
    camera.playStageReveal();
    expect(camera.pose.y).toBeCloseTo(destination.y + 3);
    camera.update(0.5);
    expect(camera.pose.y).toBeCloseTo(destination.y + 3 * Math.cos(Math.PI / 8) ** 2);
    camera.update(0.5);
    expect(camera.pose.y).toBeCloseTo(destination.y + 1.5);
    camera.update(1);
    expect(camera.pose).toEqual(destination);
    expect(camera.busy).toBe(false);
  });
});

describe('CinematicCamera (CutSceneCameraAsset ops)', () => {
  it('interpolates PAN_Y (pitch axis) over its duration', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0.1, pitch: 0.05 });
    camera.playOps([op(10, 'PAN_Y', 50, 2)], () => null);
    camera.update(1);
    const mid = camera.pose.pitch;
    expect(mid).toBeCloseTo(Math.atan2(25 + Math.sin(0.05), Math.cos(0.05)));
    camera.update(1);
    expect(camera.pose.pitch).toBeCloseTo(Math.atan2(50 + Math.sin(0.05), Math.cos(0.05)), 5);
    expect(camera.busy).toBe(false);
  });

  it('interpolates PAN_X (yaw axis) over its duration', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playOps([op(9, 'PAN_X', 90, 2)], () => null);
    camera.update(1);
    expect(camera.pose.yaw).toBeCloseTo(-Math.atan(45));
    camera.update(1);
    expect(camera.pose.yaw).toBeCloseTo(-Math.atan(90));
  });

  it('resolves SET_POS from the actor lookup and SET_LOOKAT angles', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playOps(
      [op(1, 'SET_POS', 0, 0, 7), op(2, 'SET_LOOKAT', 0, 0, 9)],
      (actorId) => (actorId === 7 ? { x: 10, y: 2, z: 3 } : { x: 1, y: 2, z: 9 }),
    );
    expect(camera.pose).toMatchObject({ x: 10, y: 2, z: 3, pitch: 0 });
    expect(camera.pose.yaw).toBeCloseTo(Math.atan2(9, -6));
    expect(camera.busy).toBe(false);
  });

  it('ZOOM moves the eye along the view axis', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playOps([op(5, 'ZOOM', 4, 1)], () => null);
    camera.update(0.5);
    // ExecCutSceneCameraCommand case 5 negates Arg0 before MoveLookEye.
    expect(camera.pose.z).toBeCloseTo(-2);
  });

  it('schedules simultaneous translations with native ramp durations', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1, z: 0, yaw: 0, pitch: 0 });
    const dolly = { ...op(6, 'DOLLY_X', 8, 7), arg1: 1, arg2: 5 };
    expect(cameraProgress(dolly, 1)).toBeCloseTo(0.125);
    expect(cameraProgress(dolly, 2)).toBeCloseTo(0.375);
    expect(cameraProgress(dolly, 6)).toBeCloseTo(0.975);
    camera.playOps([dolly, op(7, 'DOLLY_Y', 7, 7), op(8, 'DOLLY_Z', 4, 2)], () => null);
    camera.update(1);
    expect(camera.pose).toMatchObject({ x: 1, y: 2, z: 2 });
    expect(camera.busy).toBe(true);
    camera.update(6);
    expect(camera.pose).toMatchObject({ x: 8, y: 8, z: 4 });
    expect(camera.busy).toBe(false);
  });
});

describe('CinematicCamera (boss initialisers 13-16)', () => {
  const anchor = { x: 10, y: 5, z: 20 };

  function orbit(angleDeg: number, radius: number): { x: number; z: number } {
    const a = angleDeg * Math.PI / 180;
    return { x: radius * Math.cos(a), z: -radius * Math.sin(a) };
  }

  it('13 BOSS_INITIAL looks at the anchor with the decompiled 20°/5 m orbit', () => {
    const camera = new CinematicCamera();
    camera.setAnchor(anchor);
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playOps([op(13, 'BOSS_INITIAL', 0, 0)], () => null);
    camera.update(1);
    const offset = orbit(20, 5);
    expect(camera.pose.x).toBeCloseTo(anchor.x + offset.x, 4);
    expect(camera.pose.y).toBeCloseTo(anchor.y + 1.6, 4);
    expect(camera.pose.z).toBeCloseTo(anchor.z + offset.z, 4);
    expect(Number.isFinite(camera.pose.pitch)).toBe(true);
  });

  it('14 BOSS3_COMBINE_INIT uses the GameConfig 523-525 eye offset', () => {
    const camera = new CinematicCamera();
    camera.setAnchor(anchor);
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playOps([op(14, 'BOSS3_COMBINE_INIT', 0, 0)], () => null);
    camera.update(1);
    expect(camera.pose.x).toBeCloseTo(anchor.x + 27.66858, 4);
    expect(camera.pose.y).toBeCloseTo(anchor.y + 8.300573, 4);
    expect(camera.pose.z).toBeCloseTo(anchor.z + 27.66858, 4);
  });

  it('15 BOSS_INITIAL_LOOKAT_FLAG uses the 10°/5 m flag orbit', () => {
    const camera = new CinematicCamera();
    camera.setAnchor(anchor);
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.playOps([op(15, 'BOSS_INITIAL_LOOKAT_FLAG', 0, 0)], () => null);
    camera.update(1);
    const offset = orbit(10, 5);
    expect(camera.pose.x).toBeCloseTo(anchor.x + offset.x, 4);
    expect(camera.pose.z).toBeCloseTo(anchor.z + offset.z, 4);
  });

  it('16 LOOK_AT_PLAYER_INITIAL orbits the player eye and looks back at it', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 2, y: 1.7, z: 3, yaw: 0, pitch: 0 });
    camera.playOps([op(16, 'LOOK_AT_PLAYER_INITIAL', 0, 0)], () => null);
    camera.update(1);
    const offset = orbit(20, 5);
    expect(camera.pose.x).toBeCloseTo(2 + offset.x, 4);
    expect(camera.pose.y).toBeCloseTo(1.7 + 0.6, 4);
    expect(camera.pose.z).toBeCloseTo(3 + offset.z, 4);
    // Looking back at the player means the yaw points from the eye to the eye.
    expect(Number.isFinite(camera.pose.yaw)).toBe(true);
  });
});

describe('CinematicCamera rotate + shake', () => {
  it('rotateAt turns the eye towards the target and rotateEnd releases it', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.rotateAt({ x: 10, y: 1.7, z: 0 });
    camera.update(0.8);
    // Look towards +X: yaw = atan2(-dx, -dz) = atan2(-10, 0) = -PI/2.
    expect(camera.pose.yaw).toBeCloseTo(-Math.PI / 2, 3);
    expect(camera.active).toBe(true);
    camera.rotateEnd();
    expect(camera.active).toBe(false);
  });

  it('shake offsets the pose deterministically and expires', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.holdAt({ x: 0, y: 1.7, z: 0, yaw: 0, pitch: 0 });
    camera.addShake(0.5, 1);
    camera.update(0.1);
    const shaken = camera.pose;
    expect(Math.abs(shaken.x) + Math.abs(shaken.y)).toBeGreaterThan(0);
    camera.update(0.6);
    const calm = camera.pose;
    expect(calm.x).toBeCloseTo(0, 5);
    expect(calm.y).toBeCloseTo(1.7, 5);
  });
});

describe('fractional rendering between simulation ticks', () => {
  it('samples the shot and descent without anticipating a hard cut', () => {
    const camera = new CinematicCamera();
    const first = shot({ revealSeconds: 1, move: { x: 40, y: 0, z: 0 } });
    camera.playShots([first, shot({ row: 2, angle: { x: 0, y: 90, z: 0 }, revealSeconds: 1 })]);
    const start = camera.pose;
    camera.update(1);
    expect(camera.sample(1 / 120).x - start.x).toBeCloseTo(40 / 1200 ** 2, 10);
    camera.update(2.995);
    const before = camera.pose;
    expect(camera.sample(1 / 120).x - start.x).toBeCloseTo(3.6, 10);
    expect(camera.sample(1 / 120).yaw).toBe(before.yaw);
    expect(camera.pose).toEqual(before);
    camera.update(0.005);
    expect(camera.pose.yaw).toBeCloseTo(Math.PI / 2);
    expect(camera.sample(0.5)).toEqual(camera.pose);
    const end = camera.pose;
    camera.playStageReveal();
    camera.update(0.5);
    expect(camera.sample(1 / 120).y).toBeCloseTo(end.y + 3 * Math.cos((0.5 + 1 / 120) * Math.PI / 4) ** 2);
    expect(camera.sample(2)).toEqual(end);
    expect(camera.busy).toBe(true);
  });

  it('predicts rotate and shake from time without consuming simulation or blending into another set', () => {
    const camera = new CinematicCamera();
    camera.beginFrom({ x: 0, y: 1, z: 0, yaw: 0.1, pitch: 0.2 });
    camera.rotateAt({ x: 10, y: 0.5, z: 0 });
    camera.addShake(0.4);
    camera.update(0.15);
    const before = camera.pose;
    const future = camera.sample(1 / 120);
    expect(future).not.toEqual(before);
    expect(camera.sample(-1)).toEqual(before);
    expect(camera.sample(NaN)).toEqual(before);
    expect(camera.pose).toEqual(before);
    camera.update(1 / 120);
    expect(camera.pose).toEqual(future);
    camera.reset();
    camera.playOps([op(1, 'SET_POS', 0, 0, 1), op(2, 'SET_LOOKAT', 0, 0, 2)],
      id => ({ x: 200, y: 50, z: id === 1 ? 20 : 5 }));
    expect(camera.sample(1 / 120)).toMatchObject({ x: 200, y: 50, z: 20 });
  });

  const file = join(process.cwd(), 'public/assets/real/tables/cutscene_scenes.json');
  it.skipIf(!existsSync(file)).each([90, 120])('samples the original 253 zoom at %i Hz and preserves its look target in 257', hz => {
    const table = parseCutScenes(JSON.parse(readFileSync(file, 'utf8')));
    const set = table.cameraDiorama(660)!;
    const camera = new CinematicCamera();
    camera.playOps(table.cameraBlock(253), id => cameraCell(set, id));
    // 60 Hz simulation, native 3 s ease-out from z=25.5 to z=23.5.
    let ticks = 0;
    let lastZ = camera.pose.z;
    let repeated = 0;
    let fixedZ = lastZ;
    let maxError = 0;
    for (let i = 1; i <= hz * 3; i++) {
      while ((ticks + 1) * hz <= i * 60) { camera.update(1 / 60); ticks++; }
      const time = i / hz;
      const pose = camera.sample(time - ticks / 60);
      const expectedZ = 23.5 + 2 * (1 - time / 3) ** 2;
      maxError = Math.max(maxError, Math.abs(pose.z - expectedZ), Math.abs(pose.pitch - Math.atan2(-1, expectedZ - 16.5)));
      expect(pose.z).toBeLessThan(lastZ);
      if (camera.pose.z === fixedZ) repeated++;
      fixedZ = camera.pose.z;
      lastZ = pose.z;
    }
    expect(repeated).toBe((hz - 60) * 3);
    expect(maxError).toBeLessThan(1e-10);
    expect(camera.busy).toBe(false);
    camera.playOps(table.cameraBlock(257), () => null);
    const end = camera.sample(4);
    expect(end.z).toBeCloseTo(25.5);
    expect(end.pitch).toBeCloseTo(Math.atan2(-1, 9));
    expect(camera.busy).toBe(true);
    camera.update(4);
    expect(camera.pose).toEqual(end);
  });
});
