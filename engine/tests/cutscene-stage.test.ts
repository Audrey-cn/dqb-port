import { describe, expect, it } from 'vitest';
import { AnimationClip, Object3D } from 'three/webgpu';
import { NpcAnimation } from '../src/game/cast';
import { farewellRoute, markerView, paddedStage } from '../src/render/cutscene-stage';

function clip(name: string) {
  const result = new AnimationClip();
  result.name = name;
  result.duration = 2;
  return result;
}

describe('cast animation ownership', () => {
  it('replaces the idle, walk and run loops, even with a mid-frame skip', () => {
    const idle = clip('cbbm_id0');
    const walk = clip('cbbm_walk');
    const run = clip('cbbm_run');
    const animation = new NpcAnimation(new Object3D(), [idle, walk, run]);
    expect(animation.activeClip).toBe(idle.name);
    expect(animation.play('walk', 'hum_walk')).toBe(true);
    const mixer = animation.mixer!;
    mixer.update(0.5);
    expect(mixer.clipAction(walk).time).toBeCloseTo(0.5);
    expect(mixer.clipAction(idle).time).toBe(0);
    animation.play('run');
    mixer.update(0.25);
    expect(mixer.clipAction(walk).time).toBe(0);
    expect(mixer.clipAction(run).time).toBeCloseTo(0.25);
    animation.play('idle');
    mixer.update(0.1);
    expect(mixer.clipAction(idle).time).toBeCloseTo(0.1);
    expect(mixer.clipAction(run).time).toBe(0);
  });

  it('handles missing movement clips and mesh-free survey markers', () => {
    const animation = new NpcAnimation(new Object3D(), [clip('cbbm_id0')]);
    expect(animation.play('run')).toBe(false);
    expect(animation.activeClip).toBe('cbbm_id0');
    expect(new NpcAnimation(new Object3D(), []).play('walk')).toBe(false);
  });
});

describe('standalone cutscene terrain', () => {
  it('frames the Free Craft gate by npcId even though its header has a single record', () => {
    const gate = { sizeX: 7, sizeZ: 6, npcs: [{ id: 33, x: 0, y: 0, z: 3, dir: 3 }] };
    expect(markerView(gate, 0)).toBeNull();
    const pose = markerView(gate, 33)!;
    const distance = Math.hypot(0.5 - pose.x, 3.5 - pose.z);
    expect(pose.pitch).toBeLessThan(Math.atan2(0.5 - pose.y, distance));
    expect(pose.x - distance * Math.sin(pose.yaw)).toBeCloseTo(0.5);
    expect(pose.z - distance * Math.cos(pose.yaw)).toBeCloseTo(3.5);
  });

  it('pads non-cubic dioramas without transposing Z/Y or decoding part cells as air', () => {
    const { size, padded } = paddedStage({
      sizeX: 2, sizeY: 2, sizeZ: 3, cells: Uint8Array.of(1,2,3,4,5,6,7,8,9,10,11,255),
    });
    expect(size).toBe(3);
    expect(padded[1 + 5 + 25]).toBe(1);
    expect(padded[1 + 10 + 25]).toBe(3);
    expect(padded[2 + 15 + 50]).toBe(255);
    expect(padded[3 + 15 + 50]).toBe(0);
  });

  it('uses travel door direction and marker id 1, with the 8-block approach clipped to the floor', () => {
    const cells = new Uint8Array(10 * 4 * 9);
    cells.fill(4, 0, 90);
    const level = {
      sizeX: 10, sizeZ: 9, sizeY: 4, cells,
      npcs: [{ id: 1, x: 4, y: 2, z: 2, dir: 0 }],
      bgParts: [{ id: 216, x: 6, y: 2, z: 3, dir: 2 }],
    };
    expect(farewellRoute(level)).toMatchObject({
      start: { x: 4.5, y: 1, z: 0.5 }, end: { x: 4.5, y: 2, z: 2.5 }, seconds: 8 / 4.5,
    });
    expect(farewellRoute({ ...level, bgParts: [] })).toBeNull();
  });
});
