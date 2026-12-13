/** Chapter 3 rail/cart adapter.
 *
 * Item IDs: 1383 straight rail, 1384 curve, 1385 slope, 1387 wooden cart,
 * 1388 iron cart (all real `items.json` rows). The original rail graph is
 * authored from part instances; this adapter consumes a cell list and moves a
 * cart along its shortest path. Path planning only; not a claim about the
 * native vehicle physics.
 */
export interface RailPoint { x: number; y: number; z: number }

const key = (p: RailPoint) => p.x + ',' + p.y + ',' + p.z;

export function railNeighbours(a: RailPoint, b: RailPoint): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) === 1;
}

/** Shortest 4-neighbour rail path from `start` to `goal`, or null. */
export function railPath(cells: readonly RailPoint[], start: RailPoint, goal: RailPoint): RailPoint[] | null {
  const byKey = new Map(cells.map(c => [key(c), c]));
  if (!byKey.has(key(start)) || !byKey.has(key(goal))) return null;
  const queue = [start];
  const seen = new Set([key(start)]);
  const parent = new Map<string, string>();
  for (let head = 0; head < queue.length; head++) {
    const p = queue[head];
    if (key(p) === key(goal)) {
      const path: RailPoint[] = [];
      let k: string | undefined = key(p);
      while (k) { path.push(byKey.get(k)!); k = parent.get(k); }
      return path.reverse();
    }
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]] as const) {
      const n = { x: p.x + dx, y: p.y + dy, z: p.z + dz };
      const k = key(n);
      if (!byKey.has(k) || seen.has(k)) continue;
      seen.add(k); parent.set(k, key(p)); queue.push(byKey.get(k)!);
    }
  }
  return null;
}

export class RailCart {
  index = 0;
  moving = false;
  constructor(readonly path: readonly RailPoint[], readonly speed = 3) {}
  get complete(): boolean { return this.index >= this.path.length - 1; }
  get position(): RailPoint { return this.path[Math.min(this.index, this.path.length - 1)]; }
  start(): void { this.moving = !this.complete; }
  stop(): void { this.moving = false; }
  tick(seconds: number): void {
    if (!this.moving || this.complete) return;
    this.index = Math.min(this.path.length - 1, this.index + Math.max(0, seconds * this.speed));
    if (this.complete) this.moving = false;
  }
}
