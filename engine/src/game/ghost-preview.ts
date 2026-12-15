/**
 * 3D ghost block preview (v1.5 Stage 5, 2026-12-14 定稿 #2/#3).
 *
 * Replaces the old single-face 2D highlight patch with a glowing wireframe box
 * plus a translucent ghost fill sitting on the whole target cell, so a placement
 * reads as a volume in free camera instead of a sticker on one wall face.
 *
 * 2026-12-14 终版调色（SKILL §Principle 6 Diegetic Soft-Edge）：
 *  - placeable + valid anchor  -> clear soft cyan-white / pale-gold hairline
 *    plus a light translucent ghost fill;
 *  - placeable + illegal anchor -> a very soft low-alpha pale-coral / warm-grey
 *    DASHED hairline (alpha <= 0.25). A glaring bright-red solid block is
 *    explicitly forbidden — it reads as an emulator overlay, not DQ chrome;
 *  - consumable or weapon in hand -> hidden (no placement to preview);
 *  - aiming a block to break -> full 3D outline of that block, muted gold.
 *
 * The module owns its own meshes and never touches the play session's `hover`
 * contract, so the W25–W28 automation hooks keep working unchanged.
 */
import {
  BoxGeometry,
  BufferGeometry,
  Color,
  EdgesGeometry,
  Group,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Scene,
} from 'three/webgpu';

export type GhostTone = 'valid' | 'invalid' | 'break';

interface ToneSpec {
  /** Hairline colour. */
  edge: number;
  /** Translucent fill colour (usually the same hue, softer). */
  fill: number;
  /** Wireframe opacity. Invalid stays at or below 0.25 by spec. */
  edgeOpacity: number;
  /** Fill opacity; the break outline renders as outline only. */
  fillOpacity: number;
  /** Wireframe dash pattern; 0 = solid hairline. */
  dashSize: number;
  gapSize: number;
  showFill: boolean;
}

const TONE: Record<GhostTone, ToneSpec> = {
  // Placeable: clear soft cyan-white / pale-gold, light ghost fill.
  valid: {
    edge: 0x9fe8ff,
    fill: 0xbfeaff,
    edgeOpacity: 0.85,
    fillOpacity: 0.16,
    dashSize: 0,
    gapSize: 0,
    showFill: true,
  },
  // Illegal / blocked: pale-coral + warm-grey dashed hairline, alpha <= 0.25.
  // Never a bright-red solid block.
  invalid: {
    edge: 0xd9a391,
    fill: 0xc9b6ac,
    edgeOpacity: 0.24,
    fillOpacity: 0.10,
    dashSize: 0.06,
    gapSize: 0.05,
    showFill: true,
  },
  // Break target: muted warm-gold outline, no fill.
  break: {
    edge: 0xe2c76a,
    fill: 0xe2c76a,
    edgeOpacity: 0.75,
    fillOpacity: 0.08,
    dashSize: 0,
    gapSize: 0,
    showFill: false,
  },
};

export class GhostPreview {
  private readonly group = new Group();
  private readonly fill: Mesh;
  private readonly edges: LineSegments;
  private readonly edgeMaterial: LineDashedMaterial;
  private readonly fillMaterial: MeshBasicMaterial;
  private readonly cellGeometry: BufferGeometry;
  private readonly edgeGeometry: BufferGeometry;

  constructor(scene: Scene) {
    this.cellGeometry = new BoxGeometry(1, 1, 1);
    this.edgeGeometry = new EdgesGeometry(this.cellGeometry);

    this.fillMaterial = new MeshBasicMaterial({
      color: new Color(TONE.valid.fill),
      transparent: true,
      opacity: TONE.valid.fillOpacity,
      depthWrite: false,
      depthTest: true,
    });
    this.edgeMaterial = new LineDashedMaterial({
      color: new Color(TONE.valid.edge),
      transparent: true,
      opacity: TONE.valid.edgeOpacity,
      depthWrite: false,
      depthTest: true,
      dashSize: TONE.valid.dashSize,
      gapSize: TONE.valid.gapSize,
    });

    this.fill = new Mesh(this.cellGeometry, this.fillMaterial);
    this.fill.renderOrder = 2;
    this.fill.name = 'ghost-preview-fill';

    this.edges = new LineSegments(this.edgeGeometry, this.edgeMaterial);
    this.edges.renderOrder = 3;
    this.edges.name = 'ghost-preview-edges';
    // Dash distances must be computed or the material falls back to solid.
    this.edges.computeLineDistances();

    this.group.add(this.fill, this.edges);
    this.group.visible = false;
    this.group.name = 'ghost-preview';
    scene.add(this.group);
  }

  /** Show the ghost on the whole cell (x,y,z is the cell's minimum corner). */
  show(x: number, y: number, z: number, tone: GhostTone): void {
    const spec = TONE[tone];
    this.group.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.fillMaterial.color.set(spec.fill);
    this.fillMaterial.opacity = spec.fillOpacity;
    this.edgeMaterial.color.set(spec.edge);
    this.edgeMaterial.opacity = spec.edgeOpacity;
    this.edgeMaterial.dashSize = spec.dashSize;
    this.edgeMaterial.gapSize = spec.gapSize;
    this.fill.visible = spec.showFill;
    this.group.visible = true;
  }

  hide(): void {
    this.group.visible = false;
  }

  get visible(): boolean {
    return this.group.visible;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.cellGeometry.dispose();
    this.edgeGeometry.dispose();
    this.fillMaterial.dispose();
    this.edgeMaterial.dispose();
  }
}
