import * as THREE from "three";
import type { TableView } from "../../shared/types";
import { cardBackTexture, cardFaceTexture, chipTexture, dealerTexture, feltTexture, woodTexture } from "./textures";

const TABLE_RX = 2.55;
const TABLE_RZ = 1.48;
const CARD_W = 0.34;
const CARD_H = 0.48;
const CARD_T = 0.014;

export interface SeatAnchor {
  id: string;
  x: number;
  y: number;
  visible: boolean;
}

interface CardActor {
  key: string;
  mesh: THREE.Mesh;
  target: THREE.Vector3;
  targetRot: THREE.Euler;
  faceUp: boolean;
  dealt: boolean;
}

interface ChipActor {
  mesh: THREE.Mesh;
  target: THREE.Vector3;
}

function chipTone(amount: number): { face: string; edge: string } {
  if (amount >= 500) return { face: "#6d5a94", edge: "#d9d0ea" };
  if (amount >= 100) return { face: "#2a231c", edge: "#e0c48a" };
  if (amount >= 25) return { face: "#1c6842", edge: "#d7ecdf" };
  if (amount >= 5) return { face: "#a33b32", edge: "#f3d2cc" };
  return { face: "#e6ded0", edge: "#8d8374" };
}

function visualAngle(playerSeat: number, heroSeat: number, seats: number[]): number {
  const count = Math.max(seats.length, 1);
  const heroIndex = Math.max(0, seats.indexOf(heroSeat));
  const playerIndex = Math.max(0, seats.indexOf(playerSeat));
  const rank = (playerIndex - heroIndex + count) % count;
  return (rank / count) * Math.PI * 2;
}

function seatPoint(angle: number, radiusX: number, radiusZ: number): THREE.Vector3 {
  return new THREE.Vector3(-Math.sin(angle) * radiusX, 0, Math.cos(angle) * radiusZ);
}

function occupiedSeats(view: TableView | null): number[] {
  return (view?.players ?? []).map((player) => player.seat).sort((a, b) => a - b);
}

export class PokerTableScene {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cards = new Map<string, CardActor>();
  private readonly chips: ChipActor[] = [];
  private readonly chipPool: THREE.Mesh[] = [];
  private readonly faceCache = new Map<string, THREE.CanvasTexture>();
  private readonly chipCache = new Map<string, THREE.CanvasTexture>();
  private readonly backMap: THREE.CanvasTexture;
  private readonly edgeMat: THREE.MeshStandardMaterial;
  private readonly dealer: THREE.Mesh;
  private readonly clock = new THREE.Clock();
  private readonly reducedMotion: boolean;
  private frame = 0;
  private disposed = false;
  private heroSeat = 0;
  private view: TableView | null = null;
  private width = 1;
  private height = 1;
  private pointer = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 40);
    this.camera.position.set(0, 3.55, 4.45);
    this.camera.lookAt(0, 0.05, 0.1);

    this.backMap = cardBackTexture();
    this.edgeMat = new THREE.MeshStandardMaterial({ color: "#efe6d4", roughness: 0.55, metalness: 0.02 });

    this.scene.background = new THREE.Color("#100e0c");
    this.scene.fog = new THREE.Fog("#100e0c", 8, 16);

    this.buildRoom();
    this.buildTable();
    this.dealer = this.makeDealer();
    this.scene.add(this.dealer);
    this.buildLights();

    canvas.addEventListener("pointermove", this.onPointer);
  }

  setView(view: TableView | null, heroSeat: number) {
    this.view = view;
    this.heroSeat = heroSeat;
    this.syncCards();
    this.syncChips();
    this.syncDealer();
  }

  resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    const portrait = this.camera.aspect < 0.85;
    this.camera.fov = portrait ? 46 : 38;
    this.camera.position.set(0, portrait ? 6.4 : 3.55, portrait ? 6.6 : 4.45);
    this.camera.lookAt(0, portrait ? -0.55 : 0.05, portrait ? 1.15 : 0.1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
  }

  projectSeats(): SeatAnchor[] {
    if (!this.view) return [];
    const seats = occupiedSeats(this.view);
    return this.view.players.map((player) => {
      const angle = visualAngle(player.seat, this.heroSeat, seats);
      const point = seatPoint(angle, TABLE_RX + 0.28, TABLE_RZ + 0.34);
      point.y = 0.38;
      const projected = point.clone().project(this.camera);
      const x = (projected.x * 0.5 + 0.5) * this.width;
      const y = (-projected.y * 0.5 + 0.5) * this.height;
      return {
        id: player.id,
        x: Math.min(this.width - 78, Math.max(78, x)),
        y: Math.min(this.height - 92, Math.max(78, y)),
        visible: projected.z < 1,
      };
    });
  }

  start() {
    const tick = () => {
      if (this.disposed) return;
      this.frame = requestAnimationFrame(tick);
      this.update();
      this.renderer.render(this.scene, this.camera);
    };
    tick();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.renderer.domElement.removeEventListener("pointermove", this.onPointer);
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else if (material) material.dispose();
    });
    for (const texture of this.faceCache.values()) texture.dispose();
    for (const texture of this.chipCache.values()) texture.dispose();
    this.backMap.dispose();
    this.renderer.dispose();
  }

  private onPointer = (event: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = ((event.clientY - rect.top) / rect.height) * 2 - 1;
  };

  private update() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const t = this.clock.elapsedTime;
    if (!this.reducedMotion) {
      const portrait = this.camera.aspect < 0.85;
      const baseY = portrait ? 6.4 : 3.55;
      const baseZ = portrait ? 6.6 : 4.45;
      this.camera.position.x = THREE.MathUtils.lerp(this.camera.position.x, this.pointer.x * 0.18, 0.04);
      this.camera.position.y = baseY + Math.sin(t * 0.35) * 0.03;
      this.camera.position.z = baseZ + this.pointer.y * 0.08;
      this.camera.lookAt(0, portrait ? -0.55 : 0.02, portrait ? 1.15 : 0.12);
    }

    const ease = this.reducedMotion ? 1 : 1 - Math.exp(-dt * 12);
    for (const actor of this.cards.values()) {
      actor.mesh.position.lerp(actor.target, ease);
      actor.mesh.rotation.x = THREE.MathUtils.lerp(actor.mesh.rotation.x, actor.targetRot.x, ease);
      actor.mesh.rotation.y = THREE.MathUtils.lerp(actor.mesh.rotation.y, actor.targetRot.y, ease);
      actor.mesh.rotation.z = THREE.MathUtils.lerp(actor.mesh.rotation.z, actor.targetRot.z, ease);
    }
    for (const chip of this.chips) {
      chip.mesh.position.lerp(chip.target, ease);
    }
  }

  private buildRoom() {
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(9, 48),
      new THREE.MeshStandardMaterial({ color: "#1a1612", roughness: 0.92, metalness: 0.04 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.42;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const rug = new THREE.Mesh(
      new THREE.CircleGeometry(4.4, 48),
      new THREE.MeshStandardMaterial({ color: "#241c16", roughness: 0.88 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.y = -0.415;
    rug.receiveShadow = true;
    this.scene.add(rug);
  }

  private buildTable() {
    const wood = woodTexture();
    wood.wrapS = THREE.RepeatWrapping;
    wood.wrapT = THREE.RepeatWrapping;
    wood.repeat.set(3, 3);

    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1.04, 0.28, 64),
      new THREE.MeshStandardMaterial({ map: wood, color: "#6a4a2c", roughness: 0.62, metalness: 0.08 }),
    );
    body.scale.set(TABLE_RX + 0.22, 1, TABLE_RZ + 0.22);
    body.position.y = -0.16;
    body.castShadow = true;
    body.receiveShadow = true;
    this.scene.add(body);

    const rail = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.11, 18, 80),
      new THREE.MeshStandardMaterial({ map: wood, color: "#7a5430", roughness: 0.48, metalness: 0.12 }),
    );
    rail.scale.set(TABLE_RX + 0.08, TABLE_RZ + 0.08, 1);
    rail.rotation.x = Math.PI / 2;
    rail.position.y = 0.02;
    rail.castShadow = true;
    this.scene.add(rail);

    const brass = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.018, 10, 80),
      new THREE.MeshStandardMaterial({ color: "#e0c48a", roughness: 0.32, metalness: 0.72 }),
    );
    brass.scale.set(TABLE_RX - 0.04, TABLE_RZ - 0.03, 1);
    brass.rotation.x = Math.PI / 2;
    brass.position.y = 0.055;
    this.scene.add(brass);

    const felt = new THREE.Mesh(
      new THREE.CircleGeometry(1, 72),
      new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 0.86, metalness: 0.02 }),
    );
    felt.scale.set(TABLE_RX - 0.08, TABLE_RZ - 0.06, 1);
    felt.rotation.x = -Math.PI / 2;
    felt.position.y = 0.03;
    felt.receiveShadow = true;
    this.scene.add(felt);

    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.42, 0.38, 24),
      new THREE.MeshStandardMaterial({ color: "#3a2918", roughness: 0.55, metalness: 0.1 }),
    );
    pedestal.position.y = -0.46;
    pedestal.castShadow = true;
    this.scene.add(pedestal);
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight("#f0e2c8", "#1a120c", 0.55));
    const key = new THREE.SpotLight("#ffe6c2", 28, 14, Math.PI / 5, 0.45, 1.1);
    key.position.set(0.4, 5.2, 1.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 12;
    this.scene.add(key);
    this.scene.add(key.target);

    const fill = new THREE.PointLight("#9ec7b0", 6, 10, 2);
    fill.position.set(-2.4, 2.2, -1.4);
    this.scene.add(fill);

    const rim = new THREE.PointLight("#e0c48a", 4, 8, 2);
    rim.position.set(2.2, 1.6, 2.4);
    this.scene.add(rim);
  }

  private makeDealer(): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.09, 0.028, 28),
      [
        new THREE.MeshStandardMaterial({ color: "#d9c49a", roughness: 0.4 }),
        new THREE.MeshStandardMaterial({ map: dealerTexture(), roughness: 0.38 }),
        new THREE.MeshStandardMaterial({ color: "#cbb892", roughness: 0.45 }),
      ],
    );
    mesh.castShadow = true;
    mesh.visible = false;
    return mesh;
  }

  private faceMap(card: string): THREE.CanvasTexture {
    const cached = this.faceCache.get(card);
    if (cached) return cached;
    const texture = cardFaceTexture(card);
    this.faceCache.set(card, texture);
    return texture;
  }

  private makeCard(face: string | null): THREE.Mesh {
    const faceMat = new THREE.MeshStandardMaterial({
      map: face ? this.faceMap(face) : this.backMap,
      roughness: 0.42,
      metalness: 0.02,
    });
    const backMat = new THREE.MeshStandardMaterial({ map: this.backMap, roughness: 0.48, metalness: 0.02 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(CARD_W, CARD_T, CARD_H), [
      this.edgeMat,
      this.edgeMat,
      faceMat,
      backMat,
      this.edgeMat,
      this.edgeMat,
    ]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  private setCardFace(actor: CardActor, face: string | null, faceUp: boolean) {
    const materials = actor.mesh.material as THREE.MeshStandardMaterial[];
    const top = materials[2];
    top.map = faceUp && face ? this.faceMap(face) : this.backMap;
    top.needsUpdate = true;
    actor.faceUp = faceUp;
  }

  private deckOrigin(): THREE.Vector3 {
    return new THREE.Vector3(0.92, 0.08, -0.42);
  }

  private syncCards() {
    const wanted = new Map<string, { face: string | null; faceUp: boolean; position: THREE.Vector3; rotation: THREE.Euler; folded: boolean }>();
    const view = this.view;

    if (view && view.phase !== "lobby") {
      view.community.forEach((card, index) => {
        const x = (index - 2) * 0.4;
        wanted.set(`board-${index}`, {
          face: card,
          faceUp: true,
          position: new THREE.Vector3(x, 0.055, 0.02),
          rotation: new THREE.Euler(0, 0, 0),
          folded: false,
        });
      });

      const seats = occupiedSeats(view);
      for (const player of view.players) {
        const angle = visualAngle(player.seat, this.heroSeat, seats);
        const origin = seatPoint(angle, TABLE_RX * 0.62, TABLE_RZ * 0.58);
        const yaw = angle;
        const hero = player.id === view.youId;
        const show = Boolean(player.hole);
        const count = player.hole ? 2 : player.holeCount;
        for (let i = 0; i < count; i++) {
          const face = player.hole?.[i] ?? null;
          const faceUp = show;
          const spread = (i - 0.5) * (hero ? 0.2 : 0.16);
          const lift = hero ? 0.12 : 0.055;
          const tilt = hero ? -0.55 : 0;
          const pos = origin.clone();
          pos.x += Math.cos(yaw) * spread;
          pos.z += Math.sin(yaw) * spread;
          pos.y = player.folded ? 0.04 : lift;
          wanted.set(`hole-${player.id}-${i}`, {
            face,
            faceUp,
            position: pos,
            rotation: new THREE.Euler(tilt, yaw, player.folded ? 0.4 : 0),
            folded: player.folded,
          });
        }
      }
    }

    for (const [key, actor] of this.cards) {
      if (!wanted.has(key)) {
        this.scene.remove(actor.mesh);
        actor.mesh.geometry.dispose();
        this.cards.delete(key);
      }
    }

    for (const [key, spec] of wanted) {
      let actor = this.cards.get(key);
      if (!actor) {
        const mesh = this.makeCard(spec.faceUp ? spec.face : null);
        const start = this.deckOrigin();
        mesh.position.copy(start);
        mesh.rotation.set(0, 0.4, 0);
        this.scene.add(mesh);
        actor = {
          key,
          mesh,
          target: spec.position.clone(),
          targetRot: spec.rotation.clone(),
          faceUp: spec.faceUp,
          dealt: false,
        };
        this.cards.set(key, actor);
      }
      actor.target.copy(spec.position);
      actor.targetRot.copy(spec.rotation);
      this.setCardFace(actor, spec.face, spec.faceUp);
      const materials = actor.mesh.material as THREE.MeshStandardMaterial[];
      const dim = spec.folded ? 0.45 : 1;
      materials[2].color.setScalar(dim);
      materials[3].color.setScalar(dim);
    }
  }

  private takeChip(): THREE.Mesh {
    const pooled = this.chipPool.pop();
    if (pooled) {
      pooled.visible = true;
      return pooled;
    }
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.075, 0.018, 24),
      new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.12 }),
    );
    mesh.castShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  private paintChip(mesh: THREE.Mesh, amount: number) {
    const tone = chipTone(amount);
    const key = `${tone.face}-${tone.edge}`;
    let map = this.chipCache.get(key);
    if (!map) {
      map = chipTexture(tone.face, tone.edge);
      this.chipCache.set(key, map);
    }
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.map = map;
    material.color.set("#ffffff");
    material.needsUpdate = true;
  }

  private syncChips() {
    for (const chip of this.chips) {
      chip.mesh.visible = false;
      this.chipPool.push(chip.mesh);
    }
    this.chips.length = 0;
    const view = this.view;
    if (!view || view.phase === "lobby") return;

    const street = view.players.reduce((sum, player) => sum + player.streetBet, 0);
    const pot = view.pot + street;
    if (pot > 0) {
      const stacks = Math.min(10, Math.max(3, Math.round(Math.log2(pot + 1))));
      for (let i = 0; i < stacks; i++) {
        const mesh = this.takeChip();
        this.paintChip(mesh, pot);
        const start = new THREE.Vector3(0, 0.4, 0);
        mesh.position.copy(this.reducedMotion ? new THREE.Vector3(0.02 * (i % 3), 0.05 + i * 0.02, -0.42) : start);
        this.chips.push({
          mesh,
          target: new THREE.Vector3(((i % 3) - 1) * 0.05, 0.05 + i * 0.02, -0.42),
        });
      }
    }

    const seats = occupiedSeats(view);
    for (const player of view.players) {
      if (player.streetBet <= 0) continue;
      const angle = visualAngle(player.seat, this.heroSeat, seats);
      const origin = seatPoint(angle, TABLE_RX * 0.42, TABLE_RZ * 0.38);
      const count = Math.min(6, Math.max(1, Math.round(Math.log2(player.streetBet + 1))));
      for (let i = 0; i < count; i++) {
        const mesh = this.takeChip();
        this.paintChip(mesh, player.streetBet);
        mesh.position.set(origin.x, 0.4, origin.z);
        this.chips.push({
          mesh,
          target: new THREE.Vector3(origin.x + (i % 2) * 0.03, 0.05 + i * 0.02, origin.z),
        });
      }
    }
  }

  private syncDealer() {
    const view = this.view;
    const button = view?.players.find((player) => player.isButton);
    if (!view || !button || view.phase === "lobby") {
      this.dealer.visible = false;
      return;
    }
    const angle = visualAngle(button.seat, this.heroSeat, occupiedSeats(view));
    const point = seatPoint(angle, TABLE_RX * 0.5, TABLE_RZ * 0.46);
    this.dealer.visible = true;
    this.dealer.position.set(point.x, 0.055, point.z);
  }
}
