// Hand-written declarations for the exact three.js r187 surface this engine
// uses. three@0.187 ships no bundled .d.ts and @types/three is NOT installed
// (package installs are forbidden in this workspace), so this file is the
// type-checking contract. Every signature below was read from
// node_modules/three/src at the time of writing; it is a deliberate subset,
// not a full mirror. Extend it when a new API is adopted, and treat the
// installed build as the source of truth over any training-data memory.
//
// NOTE: classes are re-exported by 'three/webgpu' at runtime, so the engine
// imports every runtime value from 'three/webgpu' and 'three/tsl' only.

declare module 'three/webgpu' {
  export type ColorRepresentation = number | string | Color;

  export class Vector2 {
    constructor(x?: number, y?: number);
    x: number;
    y: number;
    set(x: number, y: number): this;
    copy(v: Vector2): this;
    clone(): Vector2;
  }

  export class Vector3 {
    constructor(x?: number, y?: number, z?: number);
    x: number;
    y: number;
    z: number;
    set(x: number, y: number, z: number): this;
    setX(x: number): this;
    setY(y: number): this;
    setZ(z: number): this;
    copy(v: Vector3): this;
    clone(): Vector3;
    add(v: Vector3): this;
    sub(v: Vector3): this;
    multiplyScalar(s: number): this;
    normalize(): this;
    length(): number;
    lengthSq(): number;
    distanceTo(v: Vector3): number;
    distanceToSquared(v: Vector3): number;
    dot(v: Vector3): number;
    cross(v: Vector3): this;
    lerp(v: Vector3, alpha: number): this;
    setFromMatrixColumn(m: Matrix4, index: number): this;
    applyEuler(e: Euler): this;
    applyQuaternion(q: Quaternion): this;
  }

  export class Euler {
    constructor(x?: number, y?: number, z?: number, order?: string);
    x: number;
    y: number;
    z: number;
    order: string;
    set(x: number, y: number, z: number, order?: string): this;
    setFromQuaternion(q: Quaternion, order?: string): this;
  }

  export class Quaternion {
    constructor(x?: number, y?: number, z?: number, w?: number);
    x: number;
    y: number;
    z: number;
    w: number;
    set(x: number, y: number, z: number, w: number): this;
    setFromEuler(e: Euler): this;
    copy(q: Quaternion): this;
    identity(): this;
  }

  export class Matrix4 {
    constructor();
    elements: number[];
    identity(): this;
    copy(m: Matrix4): this;
    clone(): Matrix4;
    setPosition(x: number, y: number, z: number): this;
    makeRotationY(theta: number): this;
    makeScale(x:number, y:number, z:number): this;
    scale(s: Vector3): this;
    determinant(): number;
    premultiply(m: Matrix4): this;
    multiplyMatrices(a: Matrix4,b: Matrix4): this;
    invert(): this;
    transpose(): this;
    multiply(m: Matrix4): this;
  }

  export class Sphere {
    constructor(center?: Vector3, radius?: number);
    center: Vector3;
    radius: number;
  }

  export class Box3 {
    constructor(min?: Vector3, max?: Vector3);
    min: Vector3;
    max: Vector3;
    set(min: Vector3, max: Vector3): this;
    setFromObject(object: Object3D): this;
  }

  export class MathUtils {
    static clamp(value: number, min: number, max: number): number;
    static lerp(x: number, y: number, t: number): number;
    static degToRad(degrees: number): number;
    static radToDeg(radians: number): number;
  }

  export class Color {
    constructor(color?: ColorRepresentation);
    r: number;
    g: number;
    b: number;
    set(color: ColorRepresentation): this;
    setHex(hex: number): this;
    setRGB(r: number, g: number, b: number): this;
    copy(c: Color): this;
  }

  export class Fog {
    constructor(color: ColorRepresentation, near?: number, far?: number);
    color: Color;
    near: number;
    far: number;
  }

  export class Object3D {
    position: Vector3;
    rotation: Euler;
    quaternion: Quaternion;
    scale: Vector3;
    visible: boolean;
    name: string;
    renderOrder: number;
    userData: Record<string, unknown>;
    frustumCulled: boolean;
    matrixAutoUpdate: boolean;
    matrixWorld: Matrix4;
    parent: Object3D | null;
    add(...objects: Object3D[]): this;
    remove(...objects: Object3D[]): this;
    removeFromParent(): this;
    clone(recursive?: boolean): Object3D;
    lookAt(x: number, y: number, z: number): void;
    updateMatrixWorld(force?: boolean): void;
    traverse(callback: (object: Object3D) => void): void;
    traverseVisible(callback: (object: Object3D) => void): void;
    getObjectByName(name: string): Object3D | undefined;
  }

  export class Scene extends Object3D {
    background: Color | Texture | null;
    fog: Fog | null;
  }

  export class Group extends Object3D {}

  export class Sprite extends Object3D {
    constructor(material?: SpriteMaterial | SpriteNodeMaterial);
    material: SpriteMaterial | SpriteNodeMaterial;
  }
  export class SpriteMaterial extends Material {
    color:Color;
    constructor(parameters?: Record<string, unknown>);
    map: Texture | null;
    needsUpdate: boolean;
  }
  export class TextureLoader {
    load(url: string): Texture;
  }
  export class ConeGeometry extends BufferGeometry {
    constructor(radius?: number, height?: number, radialSegments?: number);
  }

  export class Camera extends Object3D {}

  export class PerspectiveCamera extends Camera {
    constructor(fov?: number, aspect?: number, near?: number, far?: number);
    fov: number;
    aspect: number;
    near: number;
    far: number;
    updateProjectionMatrix(): void;
  }

  export class BufferAttribute {
    constructor(array: ArrayLike<number> | ArrayBuffer, itemSize: number, normalized?: boolean);
    array: ArrayLike<number>;
    itemSize: number;
    count: number;
    needsUpdate: boolean;
    setUsage(usage: number): this;
  }

  export class Float32BufferAttribute extends BufferAttribute {
    constructor(array: ArrayLike<number>, itemSize: number, normalized?: boolean);
  }

  export class Uint32BufferAttribute extends BufferAttribute {
    constructor(array: ArrayLike<number>, itemSize: number, normalized?: boolean);
  }

  export class BufferGeometry {
    boundingSphere: Sphere | null;
    setAttribute(name: string, attribute: BufferAttribute): this;
    getAttribute(name: string): BufferAttribute | undefined;
    /** Null when the geometry is non-indexed (r187 returns null, not undefined). */
    getIndex(): BufferAttribute | null;
    setIndex(index: BufferAttribute | number[]): this;
    computeBoundingSphere(): void;
    computeBoundingBox(): void;
    dispose(): void;
  }

  export class Material {
    name: string;
    transparent: boolean;
    opacity: number;
    depthWrite: boolean;
    depthTest: boolean;
    side: number;
    visible: boolean;
    dispose(): void;
  }

  export class NodeMaterial extends Material {
    colorNode: any;
    opacityNode: any;
    /** Generic emissive output (also feeds the MRT `emissive` channel). */
    emissiveNode: any;
    map: any;
    needsUpdate: boolean;
  }

  export class SpriteNodeMaterial extends NodeMaterial {
    constructor(parameters?: Record<string, unknown>);
    readonly isSpriteNodeMaterial: true;
    rotation: number;
    /** Copied from SpriteMaterial defaults via setDefaultValues(). */
    color: Color;
    map: Texture | null;
    needsUpdate: boolean;
  }

  /** r187 render-pipeline (PostProcessing was renamed in r183). */
  export class RenderPipeline {
    constructor(renderer: WebGPURenderer, outputNode?: any);
    readonly isRenderPipeline: true;
    renderer: WebGPURenderer;
    outputNode: any;
    outputColorTransform: boolean;
    needsUpdate: boolean;
    render(): void;
    dispose(): void;
  }

  export class MeshBasicNodeMaterial extends NodeMaterial {
    constructor(parameters?: Record<string, unknown>);
  }

  export class MeshBasicMaterial extends Material {
    constructor(parameters?: Record<string, unknown>);
    color: Color;
  }

  export class LineBasicMaterial extends Material {
    constructor(parameters?: Record<string, unknown>);
    color: Color;
  }

  export class LineDashedMaterial extends Material {
    constructor(parameters?: Record<string, unknown>);
    color: Color;
    dashSize: number;
    gapSize: number;
  }

  export class EdgesGeometry extends BufferGeometry {
    constructor(geometry?: BufferGeometry, thresholdAngle?: number);
  }

  export class BoxGeometry extends BufferGeometry {
    constructor(
      width?: number,
      height?: number,
      depth?: number,
      widthSegments?: number,
      heightSegments?: number,
      depthSegments?: number,
    );
  }

  export class SphereGeometry extends BufferGeometry {
    constructor(radius?:number,widthSegments?:number,heightSegments?:number);
  }

  export class PlaneGeometry extends BufferGeometry {
    constructor(width?: number, height?: number, widthSegments?: number, heightSegments?: number);
  }

  export class GridHelper extends LineSegments {
    constructor(size?: number, divisions?: number, color1?: ColorRepresentation, color2?: ColorRepresentation);
  }

  export class AnimationClip {
    name: string;
    duration: number;
  }

  export class AnimationAction {
    time: number;
    enabled: boolean;
    paused: boolean;
    play(): this;
    stop(): this;
    setLoop(mode: number, repetitions?: number): this;
    setEffectiveTimeScale(timeScale: number): this;
    clampWhenFinished: boolean;
    reset(): this;
    setEffectiveWeight(weight: number): this;
    getClip(): AnimationClip;
  }

  export class AnimationMixer {
    constructor(root: Object3D);
    time: number;
    timeScale: number;
    clipAction(clip: AnimationClip, optionalRoot?: Object3D): AnimationAction;
    update(deltaTime: number): this;
    stopAllAction(): this;
    uncacheRoot(root: Object3D): void;
  }

  export class MeshStandardNodeMaterial extends NodeMaterial {
    constructor(parameters?: Record<string, unknown>);
  }

  export class Mesh extends Object3D {
    constructor(geometry?: BufferGeometry, material?: Material | Material[]);
    geometry: BufferGeometry;
    material: Material | Material[];
    morphTargetInfluences?: number[];
    castShadow: boolean;
    receiveShadow: boolean;
  }

  export class InstancedMesh extends Mesh {
    constructor(geometry: BufferGeometry, material: Material | Material[], count: number);
    count: number;
    setMatrixAt(index: number, matrix: Matrix4): void;
    getMatrixAt(index: number, target: Matrix4): void;
    dispose(): void;
    instanceMatrix: BufferAttribute;
  }

  export class LineSegments extends Object3D {
    constructor(geometry?: BufferGeometry, material?: Material | Material[]);
    geometry: BufferGeometry;
    material: Material | Material[];
    computeLineDistances(): this;
  }

  export class Light extends Object3D {
    color: Color;
    intensity: number;
  }

  export class AmbientLight extends Light {
    constructor(color?: ColorRepresentation, intensity?: number);
  }

  export class DirectionalLight extends Light {
    constructor(color?: ColorRepresentation, intensity?: number);
    target: Object3D;
  }

  export class Texture {
    clone():this;
    offset:Vector2;
    repeat:Vector2;
    constructor(image?: unknown, mapping?: number, wrapS?: number, wrapT?: number, magFilter?: number, minFilter?: number);
    image: unknown;
    name: string;
    colorSpace: string;
    magFilter: number;
    minFilter: number;
    generateMipmaps: boolean;
    flipY: boolean;
    wrapS: number;
    wrapT: number;
    anisotropy: number;
    needsUpdate: boolean;
    dispose(): void;
  }

  export class CanvasTexture extends Texture {
    constructor(canvas: HTMLCanvasElement | OffscreenCanvas);
  }

  export class Info {
    render: {
      calls: number;
      frameCalls: number;
      drawCalls: number;
      triangles: number;
      points: number;
      lines: number;
      timestamp: number;
    };
    autoReset: boolean;
    reset(): void;
  }

  export class Backend {
    isWebGPUBackend?: boolean;
    isWebGLBackend?: boolean;
  }

  export class Renderer {
    domElement: HTMLCanvasElement;
    info: Info;
    backend: Backend;
    outputColorSpace: string;
    toneMapping: number;
    toneMappingExposure: number;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    setPixelRatio(value?: number): void;
    setClearColor(color: ColorRepresentation, alpha?: number): void;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
  }

  export interface WebGPURendererParameters {
    canvas?: HTMLCanvasElement | OffscreenCanvas;
    antialias?: boolean;
    alpha?: boolean;
    depth?: boolean;
    stencil?: boolean;
    forceWebGL?: boolean;
    logarithmicDepthBuffer?: boolean;
    reversedDepthBuffer?: boolean;
    samples?: number;
  }

  export class WebGPURenderer extends Renderer {
    constructor(parameters?: WebGPURendererParameters);
    readonly isWebGPURenderer: true;
    init(): Promise<this>;
  }

    // Renderer constants (values are opaque numbers/strings).
  export const SRGBColorSpace: string;
  export const NoColorSpace: string;
  export const ACESFilmicToneMapping: number;
  export const NoToneMapping: number;
  export const LinearToneMapping: number;
  export const ReinhardToneMapping: number;
  export const FrontSide: number;
  export const BackSide: number;
  export const DoubleSide: number;
  export const AdditiveBlending:number;
  export const NearestFilter: number;
  export const LinearFilter: number;
  export const LinearMipmapLinearFilter: number;
  export const ClampToEdgeWrapping: number;
  export const RepeatWrapping: number;
  export const StaticDrawUsage: number;
  export const DynamicDrawUsage: number;
  export const LoopRepeat: number;
  export const LoopOnce: number;
}

declare module 'three/tsl' {
  // TSL node graphs are dynamically typed by design; the installed runtime
  // builds nodes lazily. We keep the surface intentionally loose (`any`) and
  // rely on the API-verified call signatures instead of structural types.
  export type ShaderNode = any;
  export function attribute(name: string, nodeType?: string | null): any;
  export function texture(value: any, uvNode?: any, levelNode?: any, biasNode?: any): any;
  export function uv(uvNode?: any): any;
  export function varying(node: any): any;
  export function uniform(value: any): any;
  export function dFdx(node:any): any;
  export function dFdy(node:any): any;
  export function length(node:any): any;
  export function float(value: any): any;
  export function vec2(x?: any, y?: any): any;
  export function vec3(x?: any, y?: any, z?: any): any;
  export function vec4(x?: any, y?: any, z?: any, w?: any): any;
  export function color(value: any): any;
  export function mix(a: any, b: any, t: any): any;
  export function max(a: any, b: any): any;
  export function min(a: any, b: any): any;
  export function dot(a: any, b: any): any;
  export const normalWorld: any;
  export const positionWorld: any;
  // v2.0 render-pipeline surface (verified against node_modules/three/build/three.tsl.js).
  export function pass(scene: any, camera: any): any;
  export function mrt(config: Record<string, any>): any;
  export const output: any;
  export const emissive: any;
  export function abs(node: any): any;
  export function smoothstep(a: any, b: any, x: any): any;
  export function fract(node: any): any;
  export function sin(node: any): any;
  export function pow(a: any, b: any): any;
  export function clamp(a: any, b: any, c: any): any;
  export function Fn(fn: (...args: any[]) => any, options?: Record<string, unknown>): any;
  export function Loop(...args: any[]): any;
}

declare module 'three/addons/tsl/display/BloomNode.js' {
  /** bloom(node, strength=1, radius=0, threshold=0) */
  export function bloom(node: any, strength?: any, radius?: any, threshold?: any): any;
}

declare module 'three/addons/tsl/display/GaussianBlurNode.js' {
  /** gaussianBlur(node, directionNode, sigma, options={}) — separable; call twice. */
  export function gaussianBlur(node: any, directionNode: any, sigma: any, options?: Record<string, unknown>): any;
}

declare module 'three/addons/loaders/GLTFLoader.js' {
  export interface GLTF {
    scene: import('three/webgpu').Object3D;
    scenes: import('three/webgpu').Object3D[];
    animations: unknown[];
    cameras: unknown[];
    asset: Record<string, unknown>;
  }
  export class GLTFLoader {
    constructor();
    load(
      url: string,
      onLoad?: (gltf: GLTF) => void,
      onProgress?: (event: ProgressEvent) => void,
      onError?: (event: unknown) => void,
    ): void;
    parseAsync(data: ArrayBuffer | string, path: string): Promise<GLTF>;
    setCrossOrigin(value: string): this;
    setPath(value: string): this;
    setResourcePath(value: string): this;
    /** v2.2 Stage 2-3：EXT_meshopt_compression 解码器（MeshoptDecoder）。 */
    setMeshoptDecoder(decoder: unknown): this;
  }
}

declare module 'three/addons/libs/meshopt_decoder.module.js' {
  /** three r187 自带 wasm meshopt 解码器（含 ready + supported）。 */
  export const MeshoptDecoder: {
    ready: Promise<void>;
    supported: boolean;
    decodeGltfBuffer(
      target: Uint8Array,
      count: number,
      size: number,
      source: Uint8Array,
      mode: string,
      filter?: string,
    ): void;
  };
}
