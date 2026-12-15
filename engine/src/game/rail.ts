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

/**
 * Chooses a ride from the cart's placement: the nearest rail cell becomes the
 * start, the farthest reachable rail cell the destination (a single line).
 * Native rail-graph topology (TramController 0x6BF5C0) has no exported
 * adjacency model, so 6-neighbour cell adjacency is A−.
 */
export interface RailRidePlan {
  path: RailPoint[];
  start: RailPoint;
  goal: RailPoint;
}

export function railRidePlan(
  rails: readonly RailPoint[],
  cart: RailPoint,
): RailRidePlan | null {
  const cells = [...new Map(rails.map(c => [key(c), c])).values()];
  if (cells.length < 2) return null;
  let start = cells[0];
  let best = Infinity;
  for (const cell of cells) {
    const d = (cell.x - cart.x) ** 2 + (cell.y - cart.y) ** 2 + (cell.z - cart.z) ** 2;
    if (d < best) { best = d; start = cell; }
  }
  const byKey = new Map(cells.map(c => [key(c), c]));
  const dist = new Map<string, number>([[key(start), 0]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const p = queue[head];
    for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]] as const) {
      const k = key({ x: p.x + dx, y: p.y + dy, z: p.z + dz });
      if (!byKey.has(k) || dist.has(k)) continue;
      dist.set(k, dist.get(key(p))! + 1);
      queue.push(byKey.get(k)!);
    }
  }
  let goal = start, farthest = 0;
  for (const cell of cells) {
    const d = dist.get(key(cell));
    if (d !== undefined && d > farthest) { farthest = d; goal = cell; }
  }
  if (farthest === 0) return null;
  const path = railPath(cells, start, goal);
  return path && path.length >= 2 ? { path, start, goal } : null;
}

