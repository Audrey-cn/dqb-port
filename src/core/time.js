// 时间系统：昼夜循环
const DAY_LENGTH = 120; // 秒

const TIME_KEYS = [
  { t: 0.0, sky: 0x000033, ambient: 0x111122, dir: 0x222244 }, // 午夜
  { t: 0.25, sky: 0xff7744, ambient: 0x553322, dir: 0xff9966 }, // 黎明
  { t: 0.5, sky: 0x87ceeb, ambient: 0xffffff, dir: 0xffffff }, // 白天
  { t: 0.75, sky: 0xff6633, ambient: 0x553311, dir: 0xff8855 }, // 黄昏
  { t: 1.0, sky: 0x000033, ambient: 0x111122, dir: 0x222244 }, // 午夜
];

export class TimeSystem {
  constructor(scene) {
    this.scene = scene;
    this.time = 0.25; // 从黎明开始
    this.ambientLight = null;
    this.dirLight = null;
  }

  // 初始化光照
  init() {
    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.7);
    this.scene.add(this.ambientLight);
    
    this.dirLight = new THREE.DirectionalLight(0xffffff, 0.7);
    this.dirLight.position.set(50, 100, 50);
    this.scene.add(this.dirLight);
  }

  // 更新
  update(delta) {
    // 推进时间
    this.time += delta / DAY_LENGTH;
    if (this.time >= 1.0) {
      this.time -= 1.0;
    }
    
    // 插值
    const key = this._getInterpolatedKey();
    const sky = this._lerpColor(key.sky, 0x87ceeb);
    const ambient = this._lerpColor(key.ambient, 0xffffff);
    const dir = this._lerpColor(key.dir, 0xffffff);
    
    // 应用
    this.scene.background = new THREE.Color(sky);
    this.ambientLight.color = new THREE.Color(ambient);
    this.dirLight.color = new THREE.Color(dir);
    
    // 太阳位置
    const angle = this.time * Math.PI * 2;
    this.dirLight.position.set(
      Math.cos(angle) * 100,
      Math.sin(angle) * 100,
      50
    );
  }

  _getInterpolatedKey() {
    const t = this.time;
    
    for (let i = 0; i < TIME_KEYS.length - 1; i++) {
      const curr = TIME_KEYS[i];
      const next = TIME_KEYS[i + 1];
      
      if (t >= curr.t && t <= next.t) {
        return {
          sky: this._lerpColor(curr.sky, next.sky, (t - curr.t) / (next.t - curr.t)),
          ambient: this._lerpColor(curr.ambient, next.ambient, (t - curr.t) / (next.t - curr.t)),
          dir: this._lerpColor(curr.dir, next.dir, (t - curr.t) / (next.t - curr.t)),
        };
      }
    }
    
    return TIME_KEYS[0];
  }

  _lerpColor(a, b, t) {
    const ar = (a >> 16) & 0xff;
    const ag = (a >> 8) & 0xff;
    const ab = a & 0xff;
    
    const br = (b >> 16) & 0xff;
    const bg = (b >> 8) & 0xff;
    const bb = b & 0xff;
    
    const r = Math.floor(ar + (br - ar) * t);
    const g = Math.floor(ag + (bg - ag) * t);
    const b2 = Math.floor(ab + (bb - ab) * t);
    
    return (r << 16) + (g << 8) + b2;
  }

  // 获取时间字符串
  getTimeString() {
    const hours = Math.floor(this.time * 24);
    const minutes = Math.floor((this.time * 24 - hours) * 60);
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
  }
}