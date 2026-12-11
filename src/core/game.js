// 游戏主引擎
import * as THREE from 'three';
import { World } from '../world/world.js';
import { PlayerController } from '../player/controller.js';
import { InteractionSystem } from '../player/interaction.js';
import { Inventory } from '../player/inventory.js';
import { TimeSystem } from '../core/time.js';
import { SaveSystem } from '../core/save.js';
import { NPCManager } from '../game/npc.js';
import { QuestManager } from '../game/quest.js';
import { CombatSystem } from '../game/combat.js';
import { CraftingSystem } from '../game/crafting.js';
import { RoomDetector } from '../game/room.js';
import { HUD } from '../ui/hud.js';
import { buildAtlas, getTileUV } from '../render/textures.js';

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x87ceeb);
    this.scene.fog = new THREE.Fog(0x87ceeb, 30, 80);
    
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
    this.camera.position.set(8, 20, 8);
    this.camera.rotation.order = 'YXZ';
    
    this.world = new World(this.scene, new THREE.MeshLambertMaterial({ vertexColors: true }));
    this.player = new PlayerController(this.camera, this.world);
    this.interaction = new InteractionSystem(this.camera, this.world);
    this.inventory = new Inventory();
    this.timeSystem = new TimeSystem(this.scene);
    this.saveSystem = new SaveSystem(this);
    this.npcManager = new NPCManager(this.scene, this.world);
    this.questManager = new QuestManager();
    this.combatSystem = new CombatSystem(this.scene, this.world);
    this.craftingSystem = new CraftingSystem(this.inventory);
    this.roomDetector = new RoomDetector(this.world);
    this.hud = new HUD(this);
    
    this.paused = false;
    this.lastTime = performance.now();
    this.autoSaveTimer = 0;
    this.autoSaveInterval = 60;
    
    this._init();
  }

  _init() {
    this.timeSystem.init();
    this.npcManager.init();
    
    // 初始物品
    this.inventory.addItem(1, 64); // DIRT
    this.inventory.addItem(3, 64); // STONE
    this.inventory.addItem(5, 64); // WOOD
    this.inventory.addItem(6, 64); // PLANK
    this.inventory.addItem(9, 32); // GLASS
    
    // 输入绑定
    this._bindInput();
    this._bindResize();
    
    // 指针锁定
    this.canvas.addEventListener('click', () => {
      this.canvas.requestPointerLock();
    });
    
    // 鼠标事件
    this.canvas.addEventListener('mousedown', (e) => this._onMouse(e));
    
    // 滚轮切换物品
    document.addEventListener('wheel', (e) => this._onWheel(e));
  }

  _bindInput() {
    document.addEventListener('keydown', (e) => {
      switch (e.code) {
        case 'KeyP':
          this.togglePause();
          break;
        case 'Escape':
          if (document.pointerLockElement) {
            document.exitPointerLock();
          }
          break;
        case 'Digit1':
          this.inventory.selectedSlot = 0;
          break;
        case 'Digit2':
          this.inventory.selectedSlot = 1;
          break;
        case 'Digit3':
          this.inventory.selectedSlot = 2;
          break;
        case 'Digit4':
          this.inventory.selectedSlot = 3;
          break;
        case 'Digit5':
          this.inventory.selectedSlot = 4;
          break;
        case 'Digit6':
          this.inventory.selectedSlot = 5;
          break;
        case 'Digit7':
          this.inventory.selectedSlot = 6;
          break;
        case 'Digit8':
          this.inventory.selectedSlot = 7;
          break;
        case 'Digit9':
          this.inventory.selectedSlot = 8;
          break;
        case 'KeyE':
          this.createCraftingMenu();
          break;
        case 'KeyR':
          this.refreshHUD();
          break;
      }
    });
  }

  _bindResize() {
    window.addEventListener('resize', () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  _onMouse(e) {
    if (document.pointerLockElement) {
      if (e.button === 0) {
        // 左键挖掘
        this.interaction.digBlock();
      } else if (e.button === 2) {
        // 右键放置
        const slot = this.inventory.selectedSlot;
        const item = this.inventory.getSlot(slot);
        if (item) {
          this.interaction.placeBlock(item.id);
        }
      }
    }
  }

  _onWheel(e) {
    const dir = e.deltaY > 0 ? 1 : -1;
    let newSlot = this.inventory.selectedSlot + dir;
    if (newSlot < 0) newSlot = 8;
    if (newSlot > 8) newSlot = 0;
    this.inventory.selectedSlot = newSlot;
  }

  // 创建合成菜单
  createCraftingMenu() {
    const recipes = this.craftingSystem.getUnlockedRecipes();
    
    const menu = document.createElement('div');
    menu.id = 'crafting-menu';
    menu.style.cssText = `
      position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
      background: rgba(0,0,0,0.9); color: #fff; padding: 20px;
      border: 2px solid #333; border-radius: 8px; z-index: 100;
      font-family: monospace; min-width: 400px;
    `;
    
    let html = '<h2 style="margin-bottom:10px; text-align:center;">合成</h2>';
    
    recipes.forEach((recipe, idx) => {
      const canCraft = this.craftingSystem.canCraft(recipe);
      const inputs = recipe.input.map(i => `${i.id}x${i.count}`).join(', ');
      
      html += `
        <div style="margin:8px 0; padding:8px; background:${canCraft ? '#2a2a2a' : '#1a1a1a'}; border-radius:4px;">
          <div style="color:${canCraft ? '#fff' : '#666'};">
            ${recipe.name} (${inputs} → ${recipe.output.id}x${recipe.output.count || 1})
          </div>
          ${canCraft ? `<button data-recipe="${idx}" style="margin-top:4px; padding:4px 8px; background:#4a4; border:none; border-radius:4px; color:#fff; cursor:pointer;">合成</button>` : ''}
        </div>
      `;
    });
    
    menu.innerHTML = html;
    document.body.appendChild(menu);
    
    // 按钮事件
    menu.querySelectorAll('button[data-recipe]').forEach(btn => {
      btn.addEventListener('click', () => {
        const recipe = recipes[parseInt(btn.dataset.recipe)];
        this.craftingSystem.craft(recipe);
        this.refreshHUD();
      });
    });
    
    // 点击外部关闭
    const close = (e) => {
      if (e.target !== menu && !menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('click', close);
      }
    };
    setTimeout(() => document.addEventListener('click', close), 0);
  }

  // 刷新 HUD
  refreshHUD() {
    this.hud.update();
  }

  // 开始
  start() {
    this._loop();
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    
    const now = performance.now();
    const delta = (now - this.lastTime) / 1000;
    this.lastTime = now;
    
    if (!this.paused) {
      this._update(delta);
      this._render();
    }
  }

  _update(delta) {
    this.player.update(delta);
    this.world.updateChunks(this.player.position.x, this.player.position.z);
    this.timeSystem.update(delta);
    this.npcManager.update(delta, this.player.position);
    this.combatSystem.update(delta, this.player.position);
    this.questManager.update(delta, this._getPlayerStats());
    this.saveSystem.update(delta);
    this.hud.update();
  }

  _getPlayerStats() {
    return {
      countItem: (id) => this.inventory.countItem(id),
      killCount: (type) => this.combatSystem.killCount(type),
    };
  }

  _render() {
    this.renderer.render(this.scene, this.camera);
  }

  togglePause() {
    this.paused = !this.paused;
    this.saveSystem.save();
  }
}