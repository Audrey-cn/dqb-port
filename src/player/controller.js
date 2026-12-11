// 玩家控制器：AABB 碰撞 + 移动
import * as THREE from 'three';

const GRAVITY = 24;
const JUMP_SPEED = 9;
const MOVE_SPEED = 5.5;
const SPRINT_MULT = 1.6;
const PLAYER_HEIGHT = 1.7;
const PLAYER_RADIUS = 0.3;
const EYE_HEIGHT = 1.6;
const MAX_FALL_SPEED = 50;

export class PlayerController {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.position = new THREE.Vector3(8, 20, 8);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.onGround = false;
    this.sprinting = false;
    
    this.moveForward = false;
    this.moveBackward = false;
    this.moveLeft = false;
    this.moveRight = false;
    this.jumping = false;
    
    this.yaw = 0;
    this.pitch = 0;
    
    this._inputBound = false;
  }

  // 绑定输入
  bindInput() {
    if (this._inputBound) return;
    this._inputBound = true;
    
    document.addEventListener('keydown', (e) => this._onKeyDown(e));
    document.addEventListener('keyup', (e) => this._onKeyUp(e));
    document.addEventListener('mousemove', (e) => this._onMouseMove(e));
  }

  _onKeyDown(e) {
    switch (e.code) {
      case 'KeyW':
        this.moveForward = true;
        break;
      case 'KeyS':
        this.moveBackward = true;
        break;
      case 'KeyA':
        this.moveLeft = true;
        break;
      case 'KeyD':
        this.moveRight = true;
        break;
      case 'Space':
        this.jumping = true;
        break;
      case 'ShiftLeft':
        this.sprinting = true;
        break;
    }
  }

  _onKeyUp(e) {
    switch (e.code) {
      case 'KeyW':
        this.moveForward = false;
        break;
      case 'KeyS':
        this.moveBackward = false;
        break;
      case 'KeyA':
        this.moveLeft = false;
        break;
      case 'KeyD':
        this.moveRight = false;
        break;
      case 'Space':
        this.jumping = false;
        break;
      case 'ShiftLeft':
        this.sprinting = false;
        break;
    }
  }

  _onMouseMove(e) {
    if (document.pointerLockElement) {
      this.yaw -= e.movementX * 0.002;
      this.pitch -= e.movementY * 0.002;
      this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch));
    }
  }

  // 初始化输入
  initInput() {
    this.bindInput();
  }

  // 更新
  update(delta) {
    // 应用重力
    this.velocity.y -= GRAVITY * delta;
    if (this.velocity.y < -MAX_FALL_SPEED) {
      this.velocity.y = -MAX_FALL_SPEED;
    }
    
    // 移动
    const speed = this.sprinting ? MOVE_SPEED * SPRINT_MULT : MOVE_SPEED;
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    
    if (this.moveForward) {
      this.position.add(forward.clone().multiplyScalar(speed * delta));
    }
    if (this.moveBackward) {
      this.position.add(forward.clone().multiplyScalar(-speed * delta));
    }
    if (this.moveLeft) {
      this.position.add(right.clone().multiplyScalar(-speed * delta));
    }
    if (this.moveRight) {
      this.position.add(right.clone().multiplyScalar(speed * delta));
    }
    
    // 跳跃
    if (this.jumping && this.onGround) {
      this.velocity.y = JUMP_SPEED;
      this.onGround = false;
    }
    
    // 应用速度
    this.position.add(this.velocity.clone().multiplyScalar(delta));
    
    // 碰撞检测
    this._collide();
    
    // 更新相机
    this.camera.position.copy(this.position);
    this.camera.position.y += EYE_HEIGHT;
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
  }

  // 碰撞检测
  _collide() {
    const halfWidth = PLAYER_RADIUS;
    const halfHeight = PLAYER_HEIGHT / 2;
    
    // 检查下方
    const below = this.world.getBlock(
      Math.floor(this.position.x),
      Math.floor(this.position.y - halfHeight - 0.1),
      Math.floor(this.position.z)
    );
    
    if (below !== 0) {
      this.position.y = Math.floor(this.position.y - halfHeight - 0.1) + halfHeight + 0.1;
      this.velocity.y = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }
    
    // 检查上方
    const above = this.world.getBlock(
      Math.floor(this.position.x),
      Math.floor(this.position.y + halfHeight),
      Math.floor(this.position.z)
    );
    
    if (above !== 0 && this.velocity.y > 0) {
      this.velocity.y = 0;
    }
  }
}