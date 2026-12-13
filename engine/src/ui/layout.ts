import { decodeTable } from '../assets/loaders/table';
/**
 * uGUI layout rendering — port of `ui-lab/src/ui.js` to TypeScript.
 *
 * Consumes the trimmed RectTransform trees written by `ui-lab/scripts/ingest.py`
 * and copied into `real/ui/ui.json` by `engine/scripts/sync-ui-assets.mjs`:
 *
 *   anchorMin/Max + anchoredPosition + sizeDelta + pivot -> absolute box in
 *   parent-rect space (xMin = anchorMin.x*parentW + anchoredPosition.x
 *   - pivot.x*sizeDelta.x, y flipped for CSS).
 *   localScale + quaternion z -> transform: rotate() scale() around the pivot.
 *   Image Sliced + sprite border -> CSS border-image (9-slice).
 *   CanvasGroup.alpha -> opacity cascade; Canvas.overrideSorting -> z-index.
 *   CanvasScaler -> a scaled reference sheet (see `scalerScale`).
 *
 * The geometry helpers are pure and DOM-free (tests/ui-layout.test.ts).
 */

// ---------------------------------------------------------------------------
// Types (mirror ui-lab/assets/ui.json, schema ui-lab/ui/1)
// ---------------------------------------------------------------------------

export type Vec2 = [number, number];
export type Rgba = [number, number, number, number];

export interface LayoutRect {
  anchorMin: Vec2;
  anchorMax: Vec2;
  pivot: Vec2;
  sizeDelta: Vec2;
  anchoredPosition: Vec2;
  localPosition?: [number, number, number] | null;
  localScale?: [number, number, number] | null;
  rotation?: [number, number, number, number] | null;
}

export interface SpriteRef {
  file: string;
  name?: string | null;
  border?: [number, number, number, number] | null;
  pivot?: Vec2 | null;
  pngRect?: { x: number; y: number; w: number; h: number } | null;
}

export interface ImageInfo {
  color?: Rgba | null;
  typeName?: string | null;
  fillCenter?: boolean | null;
  preserveAspect?: boolean | null;
}

export interface TextInfo {
  str?: string | null;
  fontSize?: number | null;
  fontStyle?: number | null;
  fontWeight?: number | null;
  color?: Rgba | null;
  alignment?: { horizontalName?: string | null; verticalName?: string | null } | null;
  wordWrapping?: boolean | null;
}

export interface UguiNode {
  name: string;
  path?: string;
  active?: boolean;
  rect?: LayoutRect;
  transformOnly?: boolean;
  localPosition?: [number, number, number];
  sprite?: SpriteRef | null;
  image?: ImageInfo | null;
  text?: TextInfo | null;
  canvasGroup?: { alpha?: number | null } | null;
  canvas?: { sortingOrder?: number | null; overrideSorting?: boolean | null } | null;
  children?: UguiNode[];
}

export interface ScalerSpec {
  kind: 'expand' | 'match' | 'worldspace';
  match?: number;
  pixelsPerUnit?: number;
}

export interface ScreenDef {
  slug: string;
  title?: string;
  referenceResolution: Vec2;
  scaler: ScalerSpec;
  root: UguiNode;
}

export interface SpriteRecord {
  name?: string | null;
  texture?: string | null;
  pngRect?: { x: number; y: number; w: number; h: number } | null;
  border?: [number, number, number, number] | null;
  pivot?: Vec2 | null;
  w?: number | null;
  h?: number | null;
}

export interface UiFile {
  schema: string;
  screens: Record<string, ScreenDef>;
  sprites: Record<string, SpriteRecord>;
}

// ---------------------------------------------------------------------------
// Pure geometry
// ---------------------------------------------------------------------------

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Child rect in parent-rect CSS space (origin top-left of the parent rect,
 * y flipped from Unity's bottom-left origin). Exact uGUI driven-rect math.
 */
export function layoutBox(node: UguiNode, parentW: number, parentH: number): Box {
  const r = node.rect;
  if (!r) return { left: 0, top: 0, width: 0, height: 0 };
  const [amnX, amnY] = r.anchorMin;
  const [amxX, amxY] = r.anchorMax;
  const [pvX, pvY] = r.pivot;
  const [sdX, sdY] = r.sizeDelta;
  const [apX, apY] = r.anchoredPosition;
  const xMin = amnX * parentW + apX - pvX * sdX;
  const xMax = amxX * parentW + apX + (1 - pvX) * sdX;
  const yMin = amnY * parentH + apY - pvY * sdY;
  const yMax = amxY * parentH + apY + (1 - pvY) * sdY;
  return { left: xMin, top: parentH - yMax, width: xMax - xMin, height: yMax - yMin };
}

/**
 * Plain-Transform wrappers anchor their children against a zero-size rect at
 * their localPosition (Unity falls back to Rect(0,0,0,0) when the parent is not
 * a RectTransform). Returns that zero-size box in parent-rect CSS space.
 */
export function transformBox(
  node: UguiNode,
  parentW: number,
  parentH: number,
  parentPivot: Vec2,
): Box {
  const lp = node.localPosition ?? [0, 0, 0];
  const pivotCssX = parentPivot[0] * parentW;
  const pivotCssY = (1 - parentPivot[1]) * parentH;
  return { left: pivotCssX + lp[0], top: pivotCssY - lp[1], width: 0, height: 0 };
}

export interface RotationCss {
  deg: number;
  flipX: boolean;
  flipY: boolean;
}

/** Quaternion (x, y, z, w) -> CSS z-rotation plus x/y 180° flips. */
export function quatToCss(q: readonly number[] | null | undefined): RotationCss {
  if (!q || q.length < 4) return { deg: 0, flipX: false, flipY: false };
  const [x, y, z, w] = q;
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;
  if (Math.abs(w) < 1e-3 && Math.abs(z) < 1e-3 && near(Math.abs(x), 1) && near(Math.abs(y), 1)) {
    return { deg: 0, flipX: true, flipY: true };
  }
  if (Math.abs(w) < 1e-3 && Math.abs(z) < 1e-3 && near(Math.abs(y), 1)) {
    return { deg: 0, flipX: true, flipY: false };
  }
  if (Math.abs(w) < 1e-3 && Math.abs(z) < 1e-3 && near(Math.abs(x), 1)) {
    return { deg: 0, flipX: false, flipY: true };
  }
  return { deg: (2 * Math.atan2(z, w) * 180) / Math.PI, flipX: false, flipY: false };
}

/**
 * CanvasScaler emulation: scale factor for a reference resolution inside a
 * viewport. `expand` = min(width, height) scale; `match` = Unity's log-base
 * lerp between the two scales; `worldspace` = fit (min) at pixelsPerUnit.
 */
export function scalerScale(
  spec: ScalerSpec,
  reference: Vec2,
  viewportW: number,
  viewportH: number,
): number {
  const sx = viewportW / reference[0];
  const sy = viewportH / reference[1];
  if (spec.kind === 'match') {
    const m = spec.match ?? 0;
    return Math.exp(Math.log(sx) * (1 - m) + Math.log(sy) * m);
  }
  return Math.min(sx, sy);
}

export interface SliceCss {
  top: number;
  right: number;
  bottom: number;
  left: number;
  fill: boolean;
}

/**
 * Sprite border (Unity order: left, bottom, right, top) -> CSS border-image
 * sides (top, right, bottom, left). Zero borders mean "stretch whole image".
 */
export function sliceCss(
  border: readonly number[] | null | undefined,
  fillCenter: boolean = true,
): SliceCss {
  const [l, b, r, t] = (border ?? [0, 0, 0, 0]).map((v) => v || 0);
  return { top: t, right: r, bottom: b, left: l, fill: fillCenter };
}

/** CanvasGroup alpha cascade: child alpha multiplies over the subtree. */
export function accumulateAlpha(parentAlpha: number, node: UguiNode): number {
  const own = node.canvasGroup?.alpha;
  return parentAlpha * (own == null ? 1 : own);
}

/** Resolve a node by its exported `path` (e.g. "HUD/HUD_IdleCanvas/Aim"). */
export function findNode(root: UguiNode, path: string): UguiNode | null {
  if (root.path === path) return root;
  for (const child of root.children ?? []) {
    const hit = findNode(child, path);
    if (hit !== null) return hit;
  }
  return null;
}

export interface PositionedNode {
  node: UguiNode;
  /** The node's box in reference-sheet CSS space. */
  box: Box;
  /** Its parent rect size (needed to re-render the node standalone). */
  parentSize: Vec2;
  parentPivot: Vec2;
}

/**
 * Compute a node's absolute box inside the reference sheet by walking the
 * anchor chain from the root. The root's own box is the full sheet.
 */
export function absoluteBox(root: UguiNode, path: string, refW: number, refH: number): PositionedNode | null {
  const segments = path.split('/');
  if (segments[0] !== root.name) return null;
  let node: UguiNode = root;
  let box: Box = { left: 0, top: 0, width: refW, height: refH };
  let parentSize: Vec2 = [refW, refH];
  let parentPivot: Vec2 = [0.5, 0.5];
  for (let i = 1; i < segments.length; i += 1) {
    const child = (node.children ?? []).find((c) => c.name === segments[i]);
    if (child === undefined) return null;
    const pivotOfNode: Vec2 = node.rect?.pivot ?? [0.5, 0.5];
    parentSize = [box.width, box.height];
    parentPivot = pivotOfNode;
    box = child.transformOnly === true
      ? transformBox(child, box.width, box.height, pivotOfNode)
      : layoutBox(child, box.width, box.height);
    node = child;
  }
  return { node, box, parentSize, parentPivot };
}

/** Strip TMP rich text: <br> -> newline, other tags removed (values stay ja). */
export function tmpPlain(value: string): string {
  return value
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
}

// ---------------------------------------------------------------------------
// Pure parser
// ---------------------------------------------------------------------------

function asRecord(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`ui.json: ${where} must be an object`);
  }
  return value as Record<string, unknown>;
}

function asNode(value: unknown, where: string): UguiNode {
  const record = asRecord(value, where);
  if (typeof record.name !== 'string') throw new Error(`ui.json: ${where}.name must be a string`);
  return record as unknown as UguiNode;
}

/** Validate the ingested ui.json shape (throws with a readable message). */
export function parseUiFile(data: unknown): UiFile {
  const root = asRecord(data, 'root');
  if (root.schema !== 'ui-lab/ui/1') throw new Error(`ui.json: unexpected schema ${String(root.schema)}`);
  const screens = asRecord(root.screens, 'screens');
  for (const slug of ['hud', 'dialog', 'craft']) {
    const screen = asRecord(screens[slug], `screens.${slug}`);
    if (!Array.isArray(screen.referenceResolution) || screen.referenceResolution.length !== 2) {
      throw new Error(`ui.json: screens.${slug}.referenceResolution must be [w, h]`);
    }
    const scaler = asRecord(screen.scaler, `screens.${slug}.scaler`);
    if (!['expand', 'match', 'worldspace'].includes(String(scaler.kind))) {
      throw new Error(`ui.json: screens.${slug}.scaler.kind invalid`);
    }
    asNode(screen.root, `screens.${slug}.root`);
  }
  if (root.sprites === undefined) throw new Error('ui.json: missing sprites table');
  asRecord(root.sprites, 'sprites');
  return root as unknown as UiFile;
}

// ---------------------------------------------------------------------------
// DOM rendering (thin; presentation only)
// ---------------------------------------------------------------------------

/** Hotbar geometry per viewport width (pure, testable). */
export interface HotbarLayout {
  slot: number;
  gap: number;
  nameSize: number;
  showNames: boolean;
}

export function hotbarLayout(slotCount: number, viewportWidth: number): HotbarLayout {
  if (viewportWidth >= 900) return { slot: 84, gap: 8, nameSize: 13, showNames: true };
  if (viewportWidth >= 600) return { slot: 64, gap: 6, nameSize: 11, showNames: true };
  const gap = 4;
  const slot = Math.max(34, Math.min(52, Math.floor((viewportWidth - 24 - (slotCount - 1) * gap) / slotCount)));
  return { slot, gap, nameSize: 10, showNames: false };
}

export class UguiRenderer {
  private readonly sprites: Record<string, SpriteRecord>;
  private readonly baseUrl: string;

  constructor(ui: UiFile, baseUrl: string) {
    this.sprites = ui.sprites;
    this.baseUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  }

  spriteUrl(file: string): string {
    return `${this.baseUrl}real/ui/sprites/${file}`;
  }

  /** Sprite table lookup by sprite name (first file wins on collision). */
  spriteByName(name: string): (SpriteRecord & { file: string }) | null {
    for (const [file, record] of Object.entries(this.sprites)) {
      if (record.name === name) return { ...record, file };
    }
    return null;
  }

  /**
   * Apply 9-slice chrome to an element using the `.uig-frame` CSS contract
   * (custom properties consumed by styles.css). `capX`/`capY` bound the border
   * caps in px — needed on small widgets where the natural corner size (e.g.
   * SP_Button70's 89px caps) would overlap or swallow the content box.
   */
  applyNineSlice(
    el: HTMLElement,
    name: string,
    opts: { capX?: number; capY?: number; fillCenter?: boolean } = {},
  ): boolean {
    const record = this.spriteByName(name);
    if (record === null) return false;
    const slice = sliceCss(record.border, opts.fillCenter !== false);
    const capX = opts.capX ?? Number.POSITIVE_INFINITY;
    const capY = opts.capY ?? Number.POSITIVE_INFINITY;
    const top = Math.min(slice.top, capY);
    const right = Math.min(slice.right, capX);
    const bottom = Math.min(slice.bottom, capY);
    const left = Math.min(slice.left, capX);
    el.classList.add('uig-frame');
    el.style.setProperty('--uig-sprite', `url("${this.spriteUrl(record.file)}")`);
    el.style.setProperty(
      '--uig-slice',
      `${top} ${right} ${bottom} ${left}${slice.fill ? ' fill' : ''}`,
    );
    el.style.setProperty('--uig-widths', `${top}px ${right}px ${bottom}px ${left}px`);
    return true;
  }

  /**
   * Background chrome layer for a widget (uGUI layers Image and Text as
   * siblings; a separate layer keeps the 9-slice borders out of the content
   * box). Append as the widget's first child; the widget must be positioned.
   */
  chromeLayer(
    name: string,
    opts: { capX?: number; capY?: number; fillCenter?: boolean } = {},
  ): HTMLElement {
    const el = document.createElement('div');
    el.className = 'uig-chrome';
    if (!this.applyNineSlice(el, name, opts)) el.classList.add('uig-frame-fallback');
    return el;
  }

  /** Plain (non-sliced) sprite background on a synthesized element. */
  applySpriteImage(el: HTMLElement, name: string): boolean {
    const record = this.spriteByName(name);
    if (record === null) return false;
    el.style.backgroundImage = `url("${this.spriteUrl(record.file)}")`;
    el.style.backgroundRepeat = 'no-repeat';
    el.style.backgroundPosition = 'center';
    el.style.backgroundSize = '100% 100%';
    return true;
  }

  /**
   * Render a layout node subtree into `parentEl`. `parentBox` is the parent
   * rect in the same CSS space the children anchor against; `parentPivot` is
   * only used for plain-Transform wrappers. Inactive subtrees are skipped.
   * `boxOverride` pins the node to an explicit box (used to render a node
   * standalone at the position `absoluteBox` computed for it).
   */
  render(
    node: UguiNode,
    parentEl: HTMLElement,
    parentBox: Box,
    parentPivot: Vec2,
    groupAlpha: number,
    boxOverride?: Box,
  ): HTMLElement | null {
    if (node.active === false) return null;
    const div = document.createElement('div');
    div.className = 'ug-node';
    if (node.path !== undefined) div.dataset.path = node.path;

    const box = boxOverride ?? (node.transformOnly === true
      ? transformBox(node, parentBox.width, parentBox.height, parentPivot)
      : layoutBox(node, parentBox.width, parentBox.height));
    div.style.left = `${box.left}px`;
    div.style.top = `${box.top}px`;
    div.style.width = `${box.width}px`;
    div.style.height = `${box.height}px`;

    const r = node.rect;
    const scale = r?.localScale ?? [1, 1, 1];
    const rot = quatToCss(r?.rotation);
    const sx = (scale[0] ?? 1) * (rot.flipX ? -1 : 1);
    const sy = (scale[1] ?? 1) * (rot.flipY ? -1 : 1);
    if (rot.deg !== 0 || sx !== 1 || sy !== 1) {
      div.style.transform = `rotate(${rot.deg}deg) scale(${sx}, ${sy})`;
      if (r) {
        div.style.transformOrigin = `${r.pivot[0] * 100}% ${(1 - r.pivot[1]) * 100}%`;
      }
    }
    if (node.canvas?.overrideSorting === true && typeof node.canvas.sortingOrder === 'number') {
      div.style.zIndex = String(Math.trunc(node.canvas.sortingOrder));
    }

    const alpha = accumulateAlpha(groupAlpha, node);
    if (node.sprite) this.renderSpriteLayer(div, node, alpha);
    if (node.text) this.renderTextLayer(div, node, alpha);

    parentEl.appendChild(div);
    const childPivot: Vec2 = r?.pivot ?? parentPivot;
    for (const child of node.children ?? []) {
      this.render(child, div, box, childPivot, alpha);
    }
    return div;
  }

  private renderSpriteLayer(div: HTMLElement, node: UguiNode, alpha: number): void {
    const sprite = node.sprite;
    if (sprite === undefined || sprite === null) return;
    const image = node.image ?? {};
    const color = image.color ?? [1, 1, 1, 1];
    const layer = document.createElement('div');
    layer.className = 'ug-sprite';
    const url = this.spriteUrl(sprite.file);
    const slice = sliceCss(sprite.border, image.fillCenter !== false);
    const sliced = image.typeName === 'Sliced' && slice.top + slice.right + slice.bottom + slice.left > 0;

    if (sliced) {
      layer.classList.add('sliced');
      layer.style.borderStyle = 'solid';
      layer.style.borderWidth = `${slice.top}px ${slice.right}px ${slice.bottom}px ${slice.left}px`;
      layer.style.borderImageSource = `url("${url}")`;
      layer.style.borderImageSlice = `${slice.top} ${slice.right} ${slice.bottom} ${slice.left}${slice.fill ? ' fill' : ''}`;
      layer.style.borderImageWidth = `${slice.top}px ${slice.right}px ${slice.bottom}px ${slice.left}px`;
      layer.style.borderImageRepeat = 'stretch';
    } else if (image.typeName === 'Tiled') {
      layer.style.backgroundImage = `url("${url}")`;
      layer.style.backgroundSize = `${sprite.pngRect?.w ?? 0}px ${sprite.pngRect?.h ?? 0}px`;
      layer.style.backgroundRepeat = 'repeat';
      this.applyTintIfAny(layer, url, color, 'auto');
    } else {
      const size = image.preserveAspect === true ? 'contain' : '100% 100%';
      layer.style.backgroundImage = `url("${url}")`;
      layer.style.backgroundSize = size;
      layer.style.backgroundPosition = 'center';
      layer.style.backgroundRepeat = 'no-repeat';
      this.applyTintIfAny(layer, url, color, size);
    }
    layer.style.opacity = String(Math.max(0, alpha * (color[3] ?? 1)));
    div.appendChild(layer);
  }

  private applyTintIfAny(layer: HTMLElement, url: string, color: Rgba, size: string): void {
    const rgb: Rgba = [color[0] ?? 1, color[1] ?? 1, color[2] ?? 1, 1];
    if (Math.abs(rgb[0] - 1) < 1e-3 && Math.abs(rgb[1] - 1) < 1e-3 && Math.abs(rgb[2] - 1) < 1e-3) return;
    layer.style.backgroundImage = 'none';
    layer.style.backgroundColor = `rgba(${Math.round(rgb[0] * 255)}, ${Math.round(rgb[1] * 255)}, ${Math.round(rgb[2] * 255)}, 1)`;
    const mask = `url("${url}")`;
    layer.style.webkitMaskImage = mask;
    layer.style.maskImage = mask;
    layer.style.webkitMaskSize = size;
    layer.style.maskSize = size;
    layer.style.webkitMaskRepeat = 'no-repeat';
    layer.style.maskRepeat = 'no-repeat';
    layer.style.webkitMaskPosition = 'center';
    layer.style.maskPosition = 'center';
  }

  private renderTextLayer(div: HTMLElement, node: UguiNode, alpha: number): void {
    const text = node.text;
    if (text === undefined || text === null) return;
    const color = text.color ?? [1, 1, 1, 1];
    const layer = document.createElement('div');
    layer.className = 'ug-text';
    layer.style.fontSize = `${text.fontSize ?? 24}px`;
    layer.style.color = `rgba(${Math.round((color[0] ?? 1) * 255)}, ${Math.round((color[1] ?? 1) * 255)}, ${Math.round((color[2] ?? 1) * 255)}, 1)`;
    const horizontal = text.alignment?.horizontalName ?? 'Left';
    const vertical = text.alignment?.verticalName ?? 'Top';
    layer.style.justifyContent = horizontal === 'Center' ? 'center' : horizontal === 'Right' ? 'flex-end' : 'flex-start';
    layer.style.alignItems = vertical === 'Middle' ? 'center' : vertical === 'Bottom' ? 'flex-end' : 'flex-start';
    layer.style.textAlign = horizontal.toLowerCase();
    layer.style.whiteSpace = text.wordWrapping === false ? 'pre' : 'pre-line';
    const bits = text.fontStyle ?? 0;
    if ((bits & 1) !== 0) layer.style.fontWeight = '700';
    if ((bits & 2) !== 0) layer.style.fontStyle = 'italic';
    if ((bits & 4) !== 0) layer.style.textDecoration = 'underline';
    layer.textContent = tmpPlain(text.str ?? '');
    layer.style.opacity = String(Math.max(0, alpha * (color[3] ?? 1)));
    div.appendChild(layer);
  }
}

const layouts = new Map<string, Promise<UiFile>>();

/** The HUD and modal screens share the same immutable trees. */
export function loadUiFile(baseUrl: string): Promise<UiFile> {
  const url = baseUrl + 'real/ui/ui.json.gz';
  const current = layouts.get(url);
  if (current) return current;
  const request = fetch(url).then(async response => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    return parseUiFile(await decodeTable(bytes,url));
  }).catch(error => { layouts.delete(url); throw error; });
  layouts.set(url, request);
  return request;
}
