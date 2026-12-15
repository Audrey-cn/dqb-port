import { InstancedMesh, Matrix4, Mesh, type Object3D, type Scene } from 'three/webgpu';
import { bgPartModelCentre, bgPartRotationY, type BgPartCell } from '../game/bgpart-geometry';
import {onTerrain} from './field-visibility';

type Marker = {x:number; y:number; z:number; dir:number};
type Batch = {meshes:InstancedMesh[]; keys:string[]};
type Location = {batch:Batch; index:number};

/** RenderPartsGrid.CreateModel (0x687550) negates world Z for Unity.
 * PartsUnit.get_unityDirectionType (0x6377B0) maps dirs to [2,1,0,3].
 * Loaded models already have Unity Z reflected into glTF. Conjugating
 * the Unity yaw by those two reflections gives RY((dir+2)*90°).
 * A second negative scale instead puts asymmetric props (e.g. the root
 * of fallen log 23) on the opposite side of their collision boxes. */
export function bgPartModelYaw(dir:number):number {
  return bgPartRotationY(dir+2);
}

/** Rigid props already present in the map. Keep every primitive's own
 * material. Props with independent animations, flames or alpha blending
 * remain ordinary objects. One draw per primitive and spatial bucket. */
export class PartBatches {
  private readonly byCell = new Map<string,Location>();
  private readonly batches = new Set<Batch>();

  constructor(private readonly scene:Scene) {}

  add(root:Object3D, cell:BgPartCell, records:Marker[]):boolean {
    // v2.0 Stage 2-B PoC（2026-12-14）：门槛 4→2 实测村庄 draws 87→86 仅省 1，
    // 收益不明确已回退保持 4；数据见 docs/v2.0-stage2-report.md §3.2。
    if (records.length < 4) return false;
    const sources:Mesh[] = [];
    let supported = true;
    root.updateMatrixWorld(true);
    root.traverseVisible(node=>{
      if (!(node instanceof Mesh)) return;
      if (Array.isArray(node.material) || node.material.transparent || 'isSkinnedMesh' in node ||
          node.morphTargetInfluences || node.matrixWorld.determinant() <= 0) supported = false;
      sources.push(node);
    });
    if (!supported || !sources.length) return false;
    const regions = new Map<string,Marker[]>();
    for (const r of records) {
      const region = [r.x>>4,r.z>>4].join(',');
      const list = regions.get(region) ?? [];
      list.push(r);
      regions.set(region,list);
    }
    // Keep each primitive relative to the prefab root. Clone and batch
    // paths have the same handedness and positive instance determinants.
    const relative = root.matrixWorld.clone().invert();
    const local = sources.map(mesh=>relative.clone().multiply(mesh.matrixWorld));
    const placement = new Matrix4(), transform = new Matrix4();
    for (const group of regions.values()) {
      const meshes = sources.map(source=>{
        const mesh = new InstancedMesh(source.geometry,source.material,group.length);
        mesh.name = source.name;
        mesh.renderOrder = source.renderOrder;
        onTerrain(mesh,group[0]);
        this.scene.add(mesh);
        return mesh;
      });
      const batch:Batch = {meshes,keys:[]};
      this.batches.add(batch);
      group.forEach((r,index)=>{
        const centre = bgPartModelCentre(r,cell,r.dir);
        placement.makeRotationY(bgPartModelYaw(r.dir)).setPosition(centre.x,centre.y,centre.z);
        placement.scale(root.scale);
        meshes.forEach((mesh,i)=>mesh.setMatrixAt(index,transform.multiplyMatrices(placement,local[i])));
        const key = [r.x,r.y,r.z].join(',');
        batch.keys.push(key);
        this.byCell.set(key,{batch,index});
      });
    }
    return true;
  }

  /** Remove one harvested prop in O(primitives). The original bounding
   * sphere stays conservative since the set of positions only shrinks. */
  remove(key:string):boolean {
    const loc = this.byCell.get(key);
    if (!loc) return false;
    const {batch,index} = loc;
    const last = batch.keys.pop()!;
    const end = batch.keys.length;
    this.byCell.delete(key);
    if (index !== end) {
      batch.keys[index] = last;
      this.byCell.set(last,{batch,index});
    }
    const matrix = new Matrix4();
    for (const mesh of batch.meshes) {
      if (index !== end) {
        mesh.getMatrixAt(end,matrix);
        mesh.setMatrixAt(index,matrix);
        mesh.instanceMatrix.needsUpdate = true;
      }
      mesh.count = end;
      if (!end) {
        this.scene.remove(mesh);
        mesh.dispose();
      }
    }
    // Do not leave an empty GPU allocation in the scene for every cell
    // crossed during a walk. Prefab geometry/material remain cached.
    if (!end) this.batches.delete(batch);
    return true;
  }

  dispose():void {
    for (const batch of this.batches) for (const mesh of batch.meshes) {
      this.scene.remove(mesh);
      mesh.dispose(); // geometry and material remain owned by the part cache
    }
    this.batches.clear();
    this.byCell.clear();
  }
}
