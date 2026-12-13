import { bgPartFootprint, type BgPartCellCoord } from './bgpart-geometry';
import type { BgPartDefinition } from './bgparts';

export interface Occupant extends BgPartCellCoord {
  key: string;
  dir: number;
  target: BgPartDefinition;
  cells: readonly BgPartCellCoord[];
}

const keyOf = (x: number, y: number, z: number) => x + ',' + y + ',' + z;

/** World.CanMountBlockParts (0x7AEE10), TownManager.IsTownBGParts (0x55EA20).
 * A walkable plant is not necessarily replaceable. */
export function canOverwrite(p: Occupant): boolean {
  return p.target.mining?.overwrite === true && (p.target.key < 189 || p.target.key > 192);
}

/** Original DQBW contains a single origin record. Recover the logical cell
 * range World.CanAddPartsDetail checks (0x7AE450) from BGPartsCell. This is
 * independent of the optional shapes for movement. Room scans still read
 * exactly one object per origin. Buckets also tolerate overlapping old saves. */
export class PartOccupancy {
  private readonly anchors = new Map<string, Occupant>();
  private readonly cells = new Map<string, Occupant[]>();

  register(target: BgPartDefinition, x:number, y:number, z:number, dir:number): Occupant {
    const key = keyOf(x,y,z);
    this.remove(key);
    const part = {key, x,y,z, dir:dir&3, target, cells:bgPartFootprint({x,y,z},target.cell,dir).cells};
    this.anchors.set(key,part);
    for (const c of part.cells) {
      const k = keyOf(c.x,c.y,c.z);
      const bucket = this.cells.get(k);
      if (bucket) bucket.push(part);
      else this.cells.set(k,[part]);
    }
    return part;
  }

  get(key:string): number | undefined {
    return this.anchors.get(key)?.target.key;
  }

  entries(): IterableIterator<Occupant> {
    return this.anchors.values();
  }

  allAt(x:number,y:number,z:number): readonly Occupant[] {
    return this.cells.get(keyOf(x,y,z)) ?? [];
  }

  at(x:number,y:number,z:number): Occupant | undefined {
    const k = keyOf(x,y,z);
    return this.anchors.get(k) ?? this.cells.get(k)?.[0];
  }

  remove(key: string): void {
    const part = this.anchors.get(key);
    if (!part) return;
    this.anchors.delete(key);
    for (const c of part.cells) {
      const k = keyOf(c.x,c.y,c.z);
      const bucket = this.cells.get(k)!;
      if (bucket.length===1) this.cells.delete(k);
      else bucket.splice(bucket.indexOf(part),1);
    }
  }
}
