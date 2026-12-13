/**
 * Shape and validation of the runtime config table. Every number the player /
 * world / clock needs comes from here; the runtime never invents gameplay
 * values. Fixture values are placeholders until the pipeline exports real ones.
 */
export interface AtlasConfig {
  columns: number;
  rows: number;
}

export interface CameraConfig {
  fov: number;
  near: number;
  far: number;
}

export interface WorldConfig {
  generationRadiusChunks: number;
  baseHeight: number;
  amplitude: number;
  seaLevel: number;
  seed: number;
  spawnX: number;
  spawnZ: number;
}

export interface EngineConfig {
  simulationHz: number;
  dayLengthTicks: number;
  chunkSize: number;
  chunkLoadRadius: number;
  maxLoadedChunks: number;
  verticalChunks: number;
  meshJobsPerFrame: number;
  gravity: number;
  terminalVelocity?: number;
  autoClimb?: {height:number; seconds:number; reach:number; input:number; angle:number; cliffInput:number; dashRate:number};
  playerSpeed: number;
  moveInput?: {min:number;max:number;curve:number;run:number};
  sprintMultiplier: number;
  flySpeed: number;
  jumpVelocity: number;
  playerWidth: number;
  playerHeight: number;
  eyeHeight: number;
  reach: number;
  lookSensitivity: number;
  atlas: AtlasConfig;
  camera: CameraConfig;
  world: WorldConfig;
}

export function parseConfig(data: unknown): EngineConfig {
  const root = asObject(data, 'config');
  const atlas = asObject(root.atlas, 'config.atlas');
  const camera = asObject(root.camera, 'config.camera');
  const world = asObject(root.world, 'config.world');
  const climb = root.autoClimb == null ? null : asObject(root.autoClimb, 'config.autoClimb');
  const input = root.moveInput == null ? null : asObject(root.moveInput, 'config.moveInput');
  const moveInput = input ? { min:nonNegative(input,'min'), max:positive(input,'max'),
    curve:nonNegativeInteger(input,'curve'),run:positive(input,'run') } : undefined;
  if(moveInput && (moveInput.min>=moveInput.max || moveInput.max>1 || moveInput.run>1 || moveInput.curve>3))
    throw Error('Config: invalid movement response curve');

  return {
    simulationHz: positive(root, 'simulationHz'),
    dayLengthTicks: positiveInteger(root, 'dayLengthTicks'),
    chunkSize: positiveInteger(root, 'chunkSize'),
    chunkLoadRadius: positiveInteger(root, 'chunkLoadRadius'),
    maxLoadedChunks: positiveInteger(root, 'maxLoadedChunks'),
    verticalChunks: positiveInteger(root, 'verticalChunks'),
    meshJobsPerFrame: positiveInteger(root, 'meshJobsPerFrame'),
    gravity: nonNegative(root, 'gravity'),
    terminalVelocity: root.terminalVelocity == null ? undefined : positive(root,'terminalVelocity'),
    autoClimb: climb ? {
      height:positive(climb,'height'), seconds:positive(climb,'seconds'), reach:positive(climb,'reach'),
      input:positive(climb,'input'), angle:nonNegative(climb,'angle'), cliffInput:nonNegative(climb,'cliffInput'),
      dashRate:climb.dashRate===undefined ? 1 : positive(climb,'dashRate'),
    } : undefined,
    playerSpeed: nonNegative(root, 'playerSpeed'),
    moveInput,
    sprintMultiplier: nonNegative(root, 'sprintMultiplier'),
    flySpeed: nonNegative(root, 'flySpeed'),
    jumpVelocity: nonNegative(root, 'jumpVelocity'),
    playerWidth: positive(root, 'playerWidth'),
    playerHeight: positive(root, 'playerHeight'),
    eyeHeight: positive(root, 'eyeHeight'),
    reach: nonNegative(root, 'reach'),
    lookSensitivity: positive(root, 'lookSensitivity'),
    atlas: {
      columns: positiveInteger(atlas, 'columns'),
      rows: positiveInteger(atlas, 'rows'),
    },
    camera: {
      fov: positive(camera, 'fov'),
      near: positive(camera, 'near'),
      far: positive(camera, 'far'),
    },
    world: {
      generationRadiusChunks: positiveInteger(world, 'generationRadiusChunks'),
      baseHeight: positiveInteger(world, 'baseHeight'),
      amplitude: nonNegative(world, 'amplitude'),
      seaLevel: nonNegativeInteger(world, 'seaLevel'),
      seed: integer(world, 'seed'),
      spawnX: numberField(world, 'spawnX'),
      spawnZ: numberField(world, 'spawnZ'),
    },
  };
}

function asObject(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Config: "${where}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function numberField(source: Record<string, unknown>, key: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Config: "${key}" must be a finite number`);
  }
  return value;
}

function positive(source: Record<string, unknown>, key: string): number {
  const value = numberField(source, key);
  if (value <= 0) throw new Error(`Config: "${key}" must be > 0`);
  return value;
}

function nonNegative(source: Record<string, unknown>, key: string): number {
  const value = numberField(source, key);
  if (value < 0) throw new Error(`Config: "${key}" must be >= 0`);
  return value;
}

function integer(source: Record<string, unknown>, key: string): number {
  const value = numberField(source, key);
  if (!Number.isInteger(value)) throw new Error(`Config: "${key}" must be an integer`);
  return value;
}

function positiveInteger(source: Record<string, unknown>, key: string): number {
  const value = integer(source, key);
  if (value <= 0) throw new Error(`Config: "${key}" must be > 0`);
  return value;
}

function nonNegativeInteger(source: Record<string, unknown>, key: string): number {
  const value = integer(source, key);
  if (value < 0) throw new Error(`Config: "${key}" must be >= 0`);
  return value;
}
