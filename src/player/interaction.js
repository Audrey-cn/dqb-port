// 交互系统：DDA 射线 + 挖掘/放置
import * as THREE from 'three';
import { BLOCKS } from '../world/blocks.js';

const REACH_DISTANCE = 5;

export class InteractionSystem {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = REACH_DISTANCE;
  }

  // 挖掘方块
  digBlock() {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    
    const origin = this.camera.position.clone();
    const step = 0.05;
    const maxSteps = REACH_DISTANCE / step;
    
    let lastAirPos = null;
    
    for (let i = 0; i < maxSteps; i++) {
      const pos = origin.clone().add(direction.clone().multiplyScalar(i * step));
      const bx = Math.floor(pos.x);
      const by = Math.floor(pos.y);
      const bz = Math.floor(pos.z);
      
      const block = this.world.getBlock(bx, by, bz);
      
      if (block !== 0) {
        // 找到方块，移除它
        this.world.setBlock(bx, by, bz, BLOCKS.AIR);
        
        // 返回掉落的物品
        return { x: bx, y: by, z: bz, blockId: block };
      }
      
      lastAirPos = { x: bx, y: by, z: bz };
    }
    
    return null;
  }

  // 放置方块
  placeBlock(blockId) {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    
    const origin = this.camera.position.clone();
    const step = 0.05;
    const maxSteps = REACH_DISTANCE / step;
    
    let lastAirPos = null;
    
    for (let i = 0; i < maxSteps; i++) {
      const pos = origin.clone().add(direction.clone().multiplyScalar(i * step));
      const bx = Math.floor(pos.x);
      const by = Math.floor(pos.y);
      const bz = Math.floor(pos.z);
      
      const block = this.world.getBlock(bx, by, bz);
      
      if (block === 0) {
        // 找到空气，放置方块
        this.world.setBlock(bx, by, bz, blockId);
        return { x: bx, y: by, z: bz, blockId };
      }
      
      lastAirPos = { x: bx, y: by, z: bz };
    }
    
    return null;
  }

  // 获取准星指向的方块
  getTargetBlock() {
    const direction = new THREE.Vector3();
    this.camera.getWorldDirection(direction);
    
    const origin = this.camera.position.clone();
    const step = 0.05;
    const maxSteps = REACH_DISTANCE / step;
    
    for (let i = 0; i < maxSteps; i++) {
      const pos = origin.clone().add(direction.clone().multiplyScalar(i * step));
      const bx = Math.floor(pos.x);
      const by = Math.floor(pos.y);
      const bz = Math.floor(pos.z);
      
      const block = this.world.getBlock(bx, by, bz);
      
      if (block !== 0) {
        return { x: bx, y: by, z: bz, blockId: block };
      }
    }
    
    return null;
  }
}