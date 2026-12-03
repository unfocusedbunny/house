// The 3D house: loading, Sims-style floors + walls, spots you can find, and a camera that flies to them.
// Speed rules: draw only when something changes, shadows only re-drawn when something moves in the scene,
// model comes in small compressed parts that load side by side.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export type Walls = 'up' | 'cut' | 'down';
export type GardenMode = 'all' | 'ground' | 'off';
export type Level = 0 | 1 | 2;
export type ViewState = { level: Level; walls: Walls; garden: GardenMode; sun: number; move: boolean; ready: boolean };
export type SpotInfo = { id: string; level: Level; indoor: boolean; found: boolean };

export const LEVELS = ['Ground', 'Upstairs', 'Attic'] as const;

// Real sun positions for the house on a mid-July day, in summer time.
// az = compass bearing (0 north, 90 east), el = height above the horizon, both in degrees.
export const SUNS = [
  { label: '8 am', az: 80, el: 20, col: 0xffdcb6, k: 0.9, sky: 0xf4f6ff, h: 0.68 },
  { label: '1 pm', az: 163, el: 64, col: 0xfff7ec, k: 1.0, sky: 0xffffff, h: 0.8 },
  { label: '5 pm', az: 257, el: 41, col: 0xfff0da, k: 0.95, sky: 0xffffff, h: 0.75 },
  { label: '8 pm', az: 290, el: 11, col: 0xffa560, k: 1.0, sky: 0xe8d8ff, h: 0.52 },
];
// true north and east in the model's own frame (the house is turned about 52 degrees off north)
const NORTH = [-0.784, 0.62], EAST = [0.62, 0.784];
// Blender (x east, y north, z up) -> three (x, z, -y)
const CENTRE = new THREE.Vector3(5.46, 2.6, -3.34);
const PATCH_C = new THREE.Vector3(10, 0, -8.75);   // middle of the garden patch
const TMIN = new THREE.Vector3(-9, 0, -22), TMAX = new THREE.Vector3(29, 9, 4.5);
const FOOT = { x0: 0, x1: 10.92, z0: -6.68, z1: 0 };   // house outline in three's x/z
const SIDES: Record<string, [number, number]> = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] };
const OCHRE = new THREE.Color(0xd8a03a);
// legacy-light look of the first viewer (three r147), kept so the house looks the same
const LIGHT_K = Math.PI;

type Crown = { obj: THREE.Object3D; meshes: THREE.Mesh[]; ghosts: THREE.Mesh[]; sphere: THREE.Sphere; faded: number };
type InWall = { fl: string; full: THREE.Object3D; stub?: THREE.Object3D; c: THREE.Vector3; n: THREE.Vector3 };
type Spot = {
  id: string; obj: THREE.Object3D; box: THREE.Box3; centre: THREE.Vector3; level: Level; indoor: boolean;
  wall?: InWall | { full: THREE.Object3D; stub?: THREE.Object3D }; front: THREE.Vector3; mats: THREE.MeshStandardMaterial[]; el?: number;
};
type Part = { name: string; file: string; bytes: number; wait?: boolean };

// scratch objects reused every frame (no garbage while you spin the house)
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _line = new THREE.Line3();
const WALLS = (['GF', 'UF'] as const).flatMap(fl => Object.entries(SIDES).map(([side, [nx, nz]]) =>
  ({ fl, nx, nz, full: `Wall_${fl}_${side}`, stub: `Wall_${fl}_${side}_stub` })));
const ROOFS = Object.entries(SIDES).map(([side, [nx, nz]]) => ({ name: `Roof_${side}`, nx, nz }));

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class HouseView {
  readonly state: ViewState = { level: 2, walls: 'up', garden: 'all', sun: 2, move: false, ready: false };
  onState?: (s: ViewState) => void;
  onSpotClick?: (id: string | null) => void;
  onSpots?: (info: SpotInfo[]) => void;   // spots found again after a later model part arrived

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 0.5, 400);
  private controls: OrbitControls;
  private hemi = new THREE.HemisphereLight(0xffffff, 0xcdbfa8, 0.75);
  private sun = new THREE.DirectionalLight(0xfff4e2, 0.95);
  private house = new THREE.Group();
  private names = new Map<string, THREE.Object3D>();
  private crowns: Crown[] = [];
  private inWalls: InWall[] = [];
  private spots = new Map<string, Spot>();
  private meshOwner = new Map<THREE.Object3D, string>();   // mesh -> spot id
  private focus: Spot | null = null;
  private hover: Spot | null = null;
  private pin: THREE.Group;
  private pinBase = new THREE.Vector3();
  private pinUntil = 0;
  private flight: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3 } | null = null;
  private frame = 0;
  private needsRender = true;
  private shadowDirty = true;
  private dragging = false;
  private ro: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private down: { x: number; y: number; t: number } | null = null;
  private offs = new Map<string, THREE.Material>();
  private disposed = false;
  private pointers = new Set<number>();
  private multi = false;
  private spotList: { id: string; object: string; view?: { from?: 'N' | 'S' | 'E' | 'W'; el?: number } }[] = [];
  private slow = 0;
  private lastFrame = 0;

  private el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;   // the house doesn't move: re-draw shadows only when something changes
    el.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    const c = this.controls;
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.maxPolarAngle = Math.PI * 0.47;
    c.minDistance = 10;
    c.maxDistance = 170;
    c.screenSpacePanning = false;   // sliding moves along the ground, like a map
    c.addEventListener('change', () => {
      if (this.state.walls === 'cut') this.apply(false); else this.fadeTrees();
      this.invalidate();
    });
    c.addEventListener('start', () => { this.dragging = true; this.flight = null; this.kick(); });
    c.addEventListener('end', () => { this.dragging = false; });

    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    const big = !coarse && this.renderer.capabilities.maxTextureSize >= 8192;
    this.sun.shadow.mapSize.set(big ? 4096 : 2048, big ? 4096 : 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.045;
    this.scene.add(this.sun, this.sun.target, this.house);

    this.pin = this.makePin();
    this.scene.add(this.pin);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.homeView();
    this.placeSun();

    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onDown);
    dom.addEventListener('pointerup', this.onUp);
    dom.addEventListener('pointermove', this.onMove);
    dom.addEventListener('pointerleave', () => this.setHover(null));
    dom.addEventListener('pointercancel', e => { this.pointers.delete(e.pointerId); });
    // phones drop the 3D context when the app is in the background: redraw everything when it comes back
    dom.addEventListener('webglcontextlost', e => e.preventDefault());
    dom.addEventListener('webglcontextrestored', () => { this.shadowDirty = true; this.invalidate(); });
    document.addEventListener('visibilitychange', this.onVisible);
  }

  // ---------- loading ----------
  async load(manifestUrl: string, onProgress: (frac: number) => void) {
    const base = manifestUrl.replace(/[^/]*$/, '');
    const manifest: { parts: Part[] } = await (await fetch(manifestUrl)).json();
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const first = manifest.parts.filter(p => p.wait !== false);
    const later = manifest.parts.filter(p => p.wait === false);
    const total = first.reduce((a, p) => a + p.bytes, 0) || 1;
    const got = new Map<string, number>();
    const report = () => onProgress(Math.min(0.92, ([...got.values()].reduce((a, b) => a + b, 0) / total) * 0.92));
    // everything the first screen needs downloads side by side
    const bufs = await Promise.all(first.map(p => this.fetchWithProgress(base + p.file, n => { got.set(p.name, n); report(); })));
    if (this.disposed) return;
    for (const buf of bufs) await this.addPart(loader, buf);
    onProgress(0.97);
    this.afterLoad();
    // warm up the shaders before the curtain lifts, so the first spin doesn't stutter
    await this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    onProgress(1);
    this.state.ready = true;
    this.emit();
    // bigger, less important parts (later: the surroundings) come in quietly afterwards
    for (const p of later) {
      this.fetchWithProgress(base + p.file, () => {}).then(b => this.addPart(loader, b)).then(() => {
        if (this.disposed) return;
        this.afterLoad();
        if (this.spotList.length) this.onSpots?.(this.registerSpots(this.spotList));
        this.invalidate();
      }).catch(e => console.warn(e));
    }
  }

  private async fetchWithProgress(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`Could not load ${url}`);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); n += value.byteLength; onBytes(n);
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.byteLength; }
    return out.buffer;
  }

  private async addPart(loader: GLTFLoader, buf: ArrayBuffer) {
    const gltf = await loader.parseAsync(buf, '');
    const root = gltf.scene.getObjectByName('House') ?? gltf.scene;
    for (const child of [...root.children]) this.house.add(child);   // parts share the same "House" frame
    this.house.updateMatrixWorld(true);
  }

  private afterLoad() {
    this.names.clear();
    this.house.traverse(o => { if (o.name && !this.names.has(o.name)) this.names.set(o.name, o); });
    this.house.traverse(o => {
      if (!(o as THREE.Mesh).isMesh || o.userData.prepped) return;
      o.userData.prepped = true;
      const mesh = o as THREE.Mesh;
      mesh.castShadow = !/^(Lot|Ground)/.test(mesh.name);
      mesh.receiveShadow = true;
      const m = mesh.material as THREE.MeshStandardMaterial;
      if (m && m.map) m.map.anisotropy = 4;
      // Seams: outside wall pieces overlap at corners and between floors. Fixed order of who wins,
      // so nothing flickers through as dotted lines (fix pass, Dec 2).
      const wm = /^Wall_(GF|UF)_([NESW])(?:_stub)?(?:_\d+)?$/.exec(mesh.name);
      if (m && m.name === 'plaster' && wm) mesh.material = this.offsetMat(m, (wm[1] === 'GF' ? 1 : 0) + ('NS'.includes(wm[2]) ? 1 : 0));
      if (m && ['cap', 'inner_gf', 'inner_uf', 'underside', 'timber'].includes(m.name) && !m.polygonOffset) {
        m.polygonOffset = true; m.polygonOffsetFactor = 3; m.polygonOffsetUnits = 6;
      }
      if (m && m.name === 'glass') {   // see-through window glass (Mimi, Dec 2)
        m.transparent = true; m.opacity = 0.28; m.depthWrite = false;
        m.color.set(0xd6ebf5); m.roughness = 0.05; m.metalness = 0;
        mesh.castShadow = false; mesh.renderOrder = 2;
      }
    });
    // big tree crown: goes see-through when it sits between you and the house
    this.house.traverse(o => {
      if (o.name !== 'Tree_Plane_crown' || o.userData.crown) return;
      o.userData.crown = true;
      const meshes: THREE.Mesh[] = [];
      o.traverse(k => { if ((k as THREE.Mesh).isMesh && !k.userData.ghost) meshes.push(k as THREE.Mesh); });
      for (const k of meshes) if (!k.userData.ownMat) { k.material = (k.material as THREE.Material).clone(); k.userData.ownMat = true; }
      // depth-only twins: when faded, only the crown's front surface shows (one soft layer, not a green fog)
      const ghosts = meshes.map(k => {
        const g = new THREE.Mesh(k.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
        g.position.copy(k.position); g.quaternion.copy(k.quaternion); g.scale.copy(k.scale);
        g.renderOrder = 1; g.visible = false; g.userData.ghost = true;
        k.parent!.add(g);
        return g;
      });
      const sphere = new THREE.Box3().setFromObject(o).getBoundingSphere(new THREE.Sphere());
      this.crowns.push({ obj: o, meshes, ghosts, sphere, faded: 0 });
    });
    this.inWalls = [];
    this.house.traverse(o => {
      const m = /^WallIn_(GF|UF)_\d+$/.exec(o.name);
      if (!m) return;
      const stub = this.get(o.name + '_stub');
      const box = new THREE.Box3().setFromObject(stub || o), size = box.getSize(new THREE.Vector3());
      this.inWalls.push({ fl: m[1], full: o, stub, c: box.getCenter(new THREE.Vector3()),
        n: size.x < size.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1) });
    });
    this.shadowDirty = true;
    this.apply();
  }

  private offsetMat(m: THREE.Material, k: number) {   // a copy of m pushed back k steps in depth ties
    if (!k) return m;
    const key = m.uuid + ':' + k;
    if (!this.offs.has(key)) { const c = m.clone(); c.polygonOffset = true; c.polygonOffsetFactor = k; c.polygonOffsetUnits = 2 * k; this.offs.set(key, c); }
    return this.offs.get(key)!;
  }

  get(n: string) { return this.names.get(n); }

  // ---------- spots (findable storage places) ----------
  registerSpots(list: { id: string; object: string; view?: { from?: 'N' | 'S' | 'E' | 'W'; el?: number } }[]): SpotInfo[] {
    this.spotList = list;
    const out: SpotInfo[] = [];
    for (const s of list) {
      const have = this.spots.get(s.id);
      if (have) { out.push({ id: s.id, level: have.level, indoor: have.indoor, found: true }); continue; }
      const obj = this.get(s.object);
      if (!obj) { out.push({ id: s.id, level: 0, indoor: false, found: false }); continue; }
      const box = new THREE.Box3().setFromObject(obj);
      const centre = box.getCenter(new THREE.Vector3());
      const indoor = centre.x > FOOT.x0 && centre.x < FOOT.x1 && centre.z > FOOT.z0 && centre.z < FOOT.z1;
      const level: Level = !indoor ? 0 : box.min.y < 2.6 ? 0 : box.min.y < 5.6 ? 1 : 2;
      // spots that hang on a wall stay put when that wall drops for the cutaway
      let wall: Spot['wall'];
      for (let p = obj.parent; p && p !== this.house; p = p.parent) {
        const iw = this.inWalls.find(w => w.full === p);
        if (iw) { wall = iw; break; }
        if (/^Wall_(GF|UF)_[NESW]$/.test(p.name)) { wall = { full: p, stub: this.get(p.name + '_stub') }; break; }
      }
      // which side to look from: the room side of the wall it hangs on, else from the middle of the house out
      const front = new THREE.Vector3();
      if (s.view?.from) front.set(SIDES[s.view.from][0], 0, SIDES[s.view.from][1]);
      else if (wall && 'n' in wall) front.copy(wall.n).multiplyScalar(Math.sign((centre.x - wall.c.x) * wall.n.x + (centre.z - wall.c.z) * wall.n.z) || 1);
      else if (indoor) front.set(CENTRE.x - centre.x, 0, CENTRE.z - centre.z);
      else front.set(centre.x - CENTRE.x, 0, centre.z - CENTRE.z);
      if (front.lengthSq() < 0.01) front.set(-1, 0, 1);
      front.normalize();
      // own copies of its materials, so lighting it up doesn't light up everything that shares them
      const mats: THREE.MeshStandardMaterial[] = [];
      obj.traverse(k => {
        const mesh = k as THREE.Mesh;
        if (!mesh.isMesh) return;
        this.meshOwner.set(mesh, s.id);
        const arr = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const own = arr.map(mm => {
          const c = (mm as THREE.MeshStandardMaterial).clone();
          if (c.emissive) { c.userData.e0 = c.emissive.clone(); c.userData.ei0 = c.emissiveIntensity; }
          mats.push(c); return c;
        });
        mesh.material = Array.isArray(mesh.material) ? own : own[0];
      });
      this.spots.set(s.id, { id: s.id, obj, box, centre, level, indoor, wall, front, mats, el: s.view?.el });
      out.push({ id: s.id, level, indoor, found: true });
    }
    return out;
  }

  focusSpot(id: string | null, fly = true) {
    const s = id ? this.spots.get(id) ?? null : null;
    this.focus = s;
    this.glow();
    if (!s) { this.pin.visible = false; this.apply(); this.invalidate(); return; }
    // indoors: show its floor with the walls cut away; in the attic, take the roof off so the eaves are clear
    if (s.indoor) { this.state.level = s.level; this.state.walls = s.level === 2 ? 'down' : 'cut'; }
    this.pinBase.set(s.centre.x, s.box.max.y + 0.45, s.centre.z);
    this.pin.position.copy(this.pinBase);
    this.pin.visible = true;
    this.pinUntil = performance.now() + 2600;
    if (fly) {
      const el = THREE.MathUtils.degToRad(s.el ?? (s.indoor ? 50 : 34));
      const tall = this.camera.aspect < 0.8 ? 1.35 : 1;   // phones: step back a bit to keep the room around it
      const dist = Math.max(18, s.box.getSize(new THREE.Vector3()).length() * 3) * tall;
      const dir = new THREE.Vector3(s.front.x * Math.cos(el), Math.sin(el), s.front.z * Math.cos(el));
      this.flight = {
        t0: performance.now(), dur: 950,
        p0: this.camera.position.clone(), t0v: this.controls.target.clone(),
        t1v: s.centre.clone(), p1: s.centre.clone().addScaledVector(dir, dist),
      };
    }
    this.apply();
    this.emit();
    this.kick();
  }

  private glow() {
    for (const s of this.spots.values()) {
      const on = s === this.focus ? 0.32 : s === this.hover ? 0.14 : 0;
      for (const m of s.mats) {
        if (!m.emissive) continue;
        if (on) { m.emissive.copy(OCHRE); m.emissiveIntensity = on; }
        else { m.emissive.copy(m.userData.e0); m.emissiveIntensity = m.userData.ei0; }
      }
    }
    this.invalidate();
  }

  private makePin() {
    // a plain map pin: ochre ball on a point, with an ink outline like the house's edges
    const g = new THREE.Group();
    const fill = new THREE.MeshBasicMaterial({ color: 0xd8a03a, depthTest: false });
    const ink = new THREE.MeshBasicMaterial({ color: 0x3e3b38, side: THREE.BackSide, depthTest: false });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), fill);
    const headO = new THREE.Mesh(new THREE.SphereGeometry(0.21, 20, 14), ink);
    const point = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 16), fill);
    point.rotation.x = Math.PI; point.position.y = -0.2;
    const pointO = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.42, 16), ink);
    pointO.rotation.x = Math.PI; pointO.position.y = -0.21;
    for (const [m, o] of [[headO, 10], [pointO, 10], [head, 11], [point, 11]] as const) { m.renderOrder = o; g.add(m); }
    g.position.y = 0.4;
    g.visible = false;
    return g;
  }

  // ---------- Sims-style controls ----------
  setLevel(l: number) { this.state.level = Math.max(0, Math.min(2, l)) as Level; this.apply(); this.emit(); }
  setWalls(w: Walls) { this.state.walls = w; this.apply(); this.emit(); }
  stepWalls(d: number) { const o: Walls[] = ['up', 'cut', 'down']; const i = o.indexOf(this.state.walls) + d; if (i >= 0 && i < 3) this.setWalls(o[i]); }
  cycleGarden() { this.state.garden = ({ all: 'ground', ground: 'off', off: 'all' } as const)[this.state.garden]; this.apply(); this.emit(); }
  cycleSun() { this.state.sun = (this.state.sun + 1) % SUNS.length; this.apply(); this.emit(); }
  toggleMove() {
    this.state.move = !this.state.move;
    this.controls.mouseButtons.LEFT = this.state.move ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = this.state.move ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    this.emit();
  }
  resetView() { this.flight = null; this.homeView(); this.apply(); this.invalidate(); }

  private homeView() {
    const c = this.controls;
    c.enableDamping = false; c.update(); c.enableDamping = true;   // drop any leftover spin / slide
    const az = THREE.MathUtils.degToRad(-135), el = THREE.MathUtils.degToRad(30);
    // far enough that the whole house fits the width, also on a tall phone screen
    const r = Math.max(46, 12.5 / (Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect));
    const v = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), -Math.cos(el) * Math.sin(az));
    this.camera.position.copy(CENTRE).addScaledVector(v, r);
    c.target.copy(CENTRE);
    c.update();
  }

  private emit() { this.onState?.({ ...this.state }); }

  private vis(o: THREE.Object3D | undefined, v: boolean) {
    if (o && o.visible !== v) { o.visible = v; this.shadowDirty = true; }
  }

  private placeSun() {
    const s = SUNS[this.state.sun];
    const a = THREE.MathUtils.degToRad(s.az), e = THREE.MathUtils.degToRad(s.el);
    const px = Math.sin(a) * EAST[0] + Math.cos(a) * NORTH[0], py = Math.sin(a) * EAST[1] + Math.cos(a) * NORTH[1];
    const dir = new THREE.Vector3(px * Math.cos(e), Math.sin(e), -py * Math.cos(e));
    const garden = this.state.garden !== 'off';
    const c = garden ? PATCH_C : CENTRE, half = garden ? 30 : 16;
    const pos = c.clone().addScaledVector(dir, 100);
    if (!pos.equals(this.sun.position)) this.shadowDirty = true;
    this.sun.position.copy(pos);
    this.sun.target.position.copy(c);
    this.sun.target.updateMatrixWorld();
    this.sun.color.setHex(s.col, THREE.LinearSRGBColorSpace);
    this.sun.intensity = 0.95 * s.k * LIGHT_K;
    this.hemi.color.setHex(s.sky, THREE.LinearSRGBColorSpace);
    this.hemi.groundColor.setHex(0xcdbfa8, THREE.LinearSRGBColorSpace);
    this.hemi.intensity = s.h * LIGHT_K;
    const sc = this.sun.shadow.camera;
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = 40; sc.far = 170;
    sc.updateProjectionMatrix();
  }

  private fadeTrees() {
    const seg = _line.set(this.camera.position, this.controls.target), p = _a;
    for (const c of this.crowns) {
      const live = c.obj.visible && this.isShown(c.obj) && this.state.garden === 'all';
      // 0 normal, 1 see-through (in the way), 2 whole tree hidden (camera right under it)
      const mode = !live ? 0 : this.camera.position.distanceTo(c.sphere.center) < c.sphere.radius * 1.3 ? 2 :
        seg.closestPointToPoint(c.sphere.center, true, p).distanceTo(c.sphere.center) < c.sphere.radius * 0.85 ? 1 : 0;
      if (mode === c.faded) continue;
      c.faded = mode;
      const on = mode === 1;
      for (const k of c.meshes) {
        this.vis(k, mode !== 2);
        k.renderOrder = on ? 2 : 0;
        const m = k.material as THREE.Material;
        m.transparent = on; m.opacity = on ? 0.3 : 1; m.depthWrite = !on; m.needsUpdate = true;
      }
      for (const g of c.ghosts) g.visible = on;
      this.vis(this.get('Tree_Plane_trunk'), mode !== 2);
    }
  }

  private isShown(o: THREE.Object3D) {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }

  apply(full = true) {
    const st = this.state;
    const garden = this.get('Garden');
    this.vis(garden, st.garden !== 'off');
    this.vis(this.get('Garden_Plants'), st.garden === 'all');
    this.vis(this.get('Lot'), st.garden === 'off' || !garden);
    if (full) this.placeSun();
    this.fadeTrees();
    const top = (['GF', 'UF', null] as const)[st.level];   // whose walls the wall buttons move (none on the attic)
    const attic = st.level === 2;
    this.vis(this.get('Level_UF'), st.level >= 1);
    this.vis(this.get('Level_Attic'), attic);
    this.vis(this.get('Roof'), attic && st.walls !== 'down');
    const cam = this.camera.position, tg = this.controls.target;
    const camDir = _b.subVectors(cam, tg);
    // half roof: hide the slopes facing you, keep the back ones (attic stays readable)
    for (const r of ROOFS) this.vis(this.get(r.name), !(attic && st.walls === 'cut' && r.nx * camDir.x + r.nz * camDir.z > 0));
    for (const w of WALLS) {
      let down = false;
      if (w.fl === top && st.walls === 'down') down = true;
      if (w.fl === top && st.walls === 'cut') down = w.nx * camDir.x + w.nz * camDir.z > 0;
      this.vis(this.get(w.full), !down);
      this.vis(this.get(w.stub), down);
    }
    // inside walls: Down drops them all; Cutaway drops only the ones between you and what you're looking at
    for (const w of this.inWalls) {
      let down = w.fl === top && st.walls === 'down';
      if (w.fl === top && st.walls === 'cut') {
        const a = (cam.x - w.c.x) * w.n.x + (cam.z - w.c.z) * w.n.z, b = (tg.x - w.c.x) * w.n.x + (tg.z - w.c.z) * w.n.z;
        down = a * b < 0;
      }
      this.vis(w.full, !down);
      this.vis(w.stub, down);
    }
    // the wall a found thing hangs on stays up, so the thing stays visible
    if (this.focus?.wall) { this.vis(this.focus.wall.full, true); this.vis(this.focus.wall.stub, false); }
    this.invalidate();
  }

  // ---------- picking ----------
  private pick(ev: PointerEvent): Spot | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    const hits = this.raycaster.intersectObject(this.house, true);
    for (const h of hits) {
      const o = h.object as THREE.Mesh;
      if (!o.isMesh || o.userData.ghost || !this.isShown(o)) continue;
      const m = o.material as THREE.Material;
      if (m.transparent && m.opacity < 0.5) continue;   // see-through glass and faded tree
      for (let k: THREE.Object3D | null = o; k && k !== this.house; k = k.parent) {
        const id = this.meshOwner.get(k);
        if (id) return this.spots.get(id) ?? null;
      }
      return null;   // first solid thing isn't a spot
    }
    return null;
  }
  private onDown = (e: PointerEvent) => {
    this.pointers.add(e.pointerId);
    if (this.pointers.size > 1) { this.multi = true; this.down = null; return; }   // pinch / two-finger slide: not a tap
    this.multi = false;
    this.down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    const d = this.down; this.down = null;
    if (!d || this.multi || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || performance.now() - d.t > 600) return;
    const s = this.pick(e);
    this.onSpotClick?.(s ? s.id : null);
  };
  private hoverQueued = false;
  private onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || this.dragging || this.hoverQueued) return;
    this.hoverQueued = true;
    requestAnimationFrame(() => { this.hoverQueued = false; this.setHover(this.pick(e)); });
  };
  private setHover(s: Spot | null) {
    if (s === this.hover) return;
    this.hover = s;
    this.renderer.domElement.style.cursor = s ? 'pointer' : '';
    this.glow();
  }

  // ---------- drawing (only when needed) ----------
  invalidate() { this.needsRender = true; this.kick(); }
  private kick() { if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(this.tick); }
  private tick = (now: number) => {
    this.frame = 0;
    let busy = false;
    if (this.flight) {
      const f = this.flight, k = Math.min(1, (now - f.t0) / f.dur), e = ease(k);
      this.camera.position.lerpVectors(f.p0, f.p1, e);
      this.controls.target.lerpVectors(f.t0v, f.t1v, e);
      if (k >= 1) this.flight = null;
      this.apply(false);
      busy = true;
    }
    if (this.controls.update()) busy = true;
    this.keepOnPatch();
    if (this.pin.visible && now < this.pinUntil) {
      this.pin.position.y = this.pinBase.y + Math.abs(Math.sin((now / 1000) * 3.2)) * 0.16;
      this.pin.rotation.y = now / 900;
      busy = true;
    }
    if (busy && this.lastFrame) {
      const dt = now - this.lastFrame;
      this.slow = dt > 28 && dt < 200 ? this.slow + 1 : Math.max(0, this.slow - 1);
      if (this.slow > 24 && this.renderer.getPixelRatio() > 1.5) {
        this.renderer.setPixelRatio(1.5); this.resize(); this.slow = 0;
      }
    }
    this.lastFrame = busy ? now : 0;
    if (busy || this.needsRender) {
      if (this.shadowDirty) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false; }
      this.renderer.render(this.scene, this.camera);
      this.needsRender = false;
    }
    if (busy || this.dragging) this.kick();
  };

  private keepOnPatch() {   // keep the view on the garden patch, so you can't slide the house off into nowhere
    const t = this.controls.target, c = _a.copy(t).clamp(TMIN, TMAX);
    if (!c.equals(t)) { this.camera.position.add(_b.copy(c).sub(t)); t.copy(c); }
  }

  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 30 : 26;   // tall phone screens need a wider view to fit the house
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private onVisible = () => { if (!document.hidden) { this.shadowDirty = true; this.invalidate(); } };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVisible);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
