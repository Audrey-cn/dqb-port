/** Local marker feedback for the opening. The red guide positions and
 * dropped item art come from DQBW / icon records. Billboard motion is local. */
import {
  ConeGeometry, Group, Mesh, MeshBasicMaterial, Sprite, SpriteMaterial,
  SRGBColorSpace, TextureLoader,
} from 'three/webgpu';
import type { Scene } from 'three/webgpu';
import type { IconTable } from '../game/icons';

export class TutorialGuide {
  private readonly root = new Group();
  private readonly material = new MeshBasicMaterial({ color: 0xff493e });
  private readonly arrow = new Mesh(new ConeGeometry(0.24, 0.45, 5), this.material);
  private readonly pickup = new Sprite(new SpriteMaterial({ transparent: true }));
  private item = 0;
  private time = 0;

  constructor(scene: Scene, private icons: IconTable) {
    this.root.name = 'tutorial-guide';
    this.arrow.rotation.z = Math.PI;
    this.pickup.scale.set(0.85, 0.85, 0.85);
    this.pickup.visible = false;
    this.root.add(this.arrow, this.pickup);
    scene.add(this.root);
  }

  update(dt: number, point: { x: number; y: number; z: number }, item: number): void {
    this.time += dt;
    this.root.position.set(point.x, point.y, point.z);
    this.arrow.rotation.y += dt * 2;
    this.arrow.position.y = 1.75 + Math.sin(4 * this.time) * 0.11;
    this.pickup.position.y = this.arrow.position.y - 0.98;
    if (item === this.item) return;
    this.item = item;
    const url = item && this.icons.url(item);
    const mat = this.pickup.material;
    mat.map?.dispose();
    mat.map = url ? new TextureLoader().load(url) : null;
    if (mat.map) mat.map.colorSpace = SRGBColorSpace;
    mat.needsUpdate = true;
    this.pickup.visible = !!mat.map;
  }

  dispose(): void {
    this.root.parent?.remove(this.root);
    this.pickup.material.map?.dispose();
    this.pickup.material.dispose();
    this.arrow.geometry.dispose();
    this.material.dispose();
  }
}
