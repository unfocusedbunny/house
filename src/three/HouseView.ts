// The 3D house: loading, Sims-style floors + walls, spots you can find, and a camera that flies to them.
// Speed rules: draw only when something changes, shadows only re-drawn when something moves in the scene,
// model comes in small compressed parts that load side by side.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ScreenLines, appLook, makeShellMat, materialColour, shellUniforms, type AppLook, type Look } from './looks';

export type Walls = 'up' | 'cut' | 'down';
export type GardenMode = 'all' | 'ground' | 'off';
export type Level = 0 | 1 | 2;
export type EstateMode = 'off' | 'loading' | 'on';
export type ViewState = { level: Level; walls: Walls; garden: GardenMode; sun: number; move: boolean; ready: boolean; look: AppLook; estate: EstateMode };
export type SpotInfo = { id: string; level: Level; indoor: boolean; found: boolean };
// a pin you dropped yourself: a point in the house (three's x, y, z) on a floor
// `box`: where it is shut, in the house; `path`: for a drawer, the space it slides through; `doors`: the doors in
// front of a drawer (they open first), `inside`: the drawers behind a door (they close first); `wait`: seconds left
// before it starts moving
type Mover = {
  obj: THREE.Object3D; slide: boolean; axis: THREE.Vector3; amount: number; restQ: THREE.Quaternion; restP: THREE.Vector3; t: number; to: 0 | 1;
  box: THREE.Box3; path: THREE.Box3 | null; doors: Mover[]; inside: Mover[]; wait: number;
};
const OPEN_SECS = 0.7;

export type PinDef = { id: string; pos: [number, number, number]; level: Level };
export type ScreenSpot = { x: number; y: number; on: boolean };

export const LEVELS = ['Ground', 'Upstairs', 'Attic'] as const;

// Real sun positions for the house on a mid-July day, in summer time.
// az = compass bearing (0 north, 90 east), el = height above the horizon, both in degrees.
// The sun slider runs 0..3 between these; in-between times blend the two neighbours.
export const SUNS = [
  { label: '8 am', hr: 8, az: 80, el: 20, col: 0xffdcb6, k: 0.9, sky: 0xf4f6ff, h: 0.68 },
  { label: '1 pm', hr: 13, az: 163, el: 64, col: 0xfff7ec, k: 1.0, sky: 0xffffff, h: 0.8 },
  { label: '5 pm', hr: 17, az: 257, el: 41, col: 0xfff0da, k: 0.95, sky: 0xffffff, h: 0.75 },
  { label: '8 pm', hr: 20, az: 290, el: 11, col: 0xffa560, k: 1.0, sky: 0xe8d8ff, h: 0.52 },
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
// Floor change lifts the view to that floor, but only when you're close enough for it to matter (Mimi, Dec 3).
// Heights are a bit above each floor, so the room sits in the middle of the screen.
const FLOOR_Y = [0.9, 3.7, 6.6];
const LIFT_NEAR = 30;   // metres from the camera to what you look at; the start view is ~46+
// Cutaway dead zone: a wall you look at almost edge-on keeps whatever it was doing, so it doesn't flip
// up and down as you spin past it. 0.12 is roughly 7 degrees either side.
const DEAD = 0.12, DEAD_M = 0.35;
// keyboard slide (arrows / WASD), in Sims 2 style: speed grows with how far out you are; Shift is faster
const SLIDE_KEYS: Record<string, [number, number]> = {
  ArrowUp: [0, 1], KeyW: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
// legacy-light look of the first viewer (three r147), kept so the house looks the same
const LIGHT_K = Math.PI;
// The castle estate round the house (Mimi, Dec 4): its own file, loaded only when you ask for it.
const LOT_C = new THREE.Vector3(27, 0, -32);   // middle of the walled lot (for the sun's shadows)
const LOT_AT = new THREE.Vector3(26, 0, -30);  // what the whole-lot view looks at
const EMIN = new THREE.Vector3(-12, 0, -75), EMAX = new THREE.Vector3(65, 14, 8);

type Crown = { obj: THREE.Object3D; meshes: THREE.Mesh[]; ghosts: THREE.Mesh[]; sphere: THREE.Sphere; faded: number; trunk?: THREE.Object3D };
type InWall = { fl: string; full: THREE.Object3D; stub?: THREE.Object3D; c: THREE.Vector3; n: THREE.Vector3 };
type Spot = {
  id: string; obj?: THREE.Object3D; box: THREE.Box3; centre: THREE.Vector3; mark: THREE.Vector3; level: Level; indoor: boolean;
  wall?: InWall | { full: THREE.Object3D; stub?: THREE.Object3D }; front: THREE.Vector3; mats: THREE.MeshStandardMaterial[]; el?: number; near?: number;
};
type Part = { name: string; file: string; bytes: number; wait?: boolean; lazy?: boolean };

// scratch objects reused every frame (no garbage while you spin the house)
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _line = new THREE.Line3(), _sph = new THREE.Spherical();
const _c0 = new THREE.Color(), _c1 = new THREE.Color();
const WALLS = (['GF', 'UF'] as const).flatMap(fl => Object.entries(SIDES).map(([side, [nx, nz]]) =>
  ({ fl, nx, nz, full: `Wall_${fl}_${side}`, stub: `Wall_${fl}_${side}_stub` })));
const ROOFS = Object.entries(SIDES).map(([side, [nx, nz]]) => ({ name: `Roof_${side}`, nx, nz }));

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Ink outlines, like the look-4 renders: a line round the edge of each thing, none inside its surfaces.
// Things get a back-facing twin, pushed out a few screen pixels and drawn in ink, so the lines stay the
// same thickness however far you zoom out. Twins are merged per piece that shows/hides on its own
// (a wall, a roof side, a floor...), so it's ~50 extra draws, not one per object.
// The other line styles (screen lines + filters) and the shell material live in looks.ts.
// one outward direction per corner (the average of the faces that meet there), so lines don't break at corners
const inkCache = new WeakMap<THREE.BufferGeometry, Float32Array | null>();
function inkNormals(g: THREE.BufferGeometry): Float32Array | null {
  if (inkCache.has(g)) return inkCache.get(g)!;
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  if (!pos || !nor || g.drawRange.count !== Infinity) { inkCache.set(g, null); return null; }
  const n = pos.count, at = new Map<string, number>(), acc: number[] = [], idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const key = Math.round(pos.getX(i) * 1e4) + ',' + Math.round(pos.getY(i) * 1e4) + ',' + Math.round(pos.getZ(i) * 1e4);
    let j = at.get(key);
    if (j === undefined) { j = acc.length / 3; at.set(key, j); acc.push(0, 0, 0); }
    acc[3 * j] += nor.getX(i); acc[3 * j + 1] += nor.getY(i); acc[3 * j + 2] += nor.getZ(i);
    idx[i] = j;
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = idx[i], x = acc[3 * j], y = acc[3 * j + 1], z = acc[3 * j + 2], l = Math.hypot(x, y, z) || 1;
    out[3 * i] = x / l; out[3 * i + 1] = y / l; out[3 * i + 2] = z / l;
  }
  inkCache.set(g, out);
  return out;
}

export class HouseView {
  readonly state: ViewState = { level: 2, walls: 'up', garden: 'all', sun: 2, move: false, ready: false, look: 'ink', estate: 'off' };
  onState?: (s: ViewState) => void;
  onSpotClick?: (id: string | null, x: number, y: number) => void;   // x, y: where you tapped, in page pixels
  onSpots?: (info: SpotInfo[]) => void;   // spots found again after a later model part arrived
  onFrame?: () => void;   // after each drawn frame (the dots on the spots follow the house)
  onPlace?: (p: PinDef | null) => void;   // "Drop a pin": where you tapped (null: nothing solid there)
  placing = false;
  // how much of the screen the find card (and the search bar on top) covers (px), so a found spot lands in
  // the part you can still see
  insets = { right: 0, bottom: 0, top: 0 };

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
  // Doors and drawers that open (model v21): each is its own node with how it moves in its extras.
  // t goes 0 (closed, as modelled) to 1 (open); tapping one flips where it's heading.
  private movers = new Map<THREE.Object3D, Mover>();
  private moving = new Set<Mover>();
  private moverFrame = 0;
  private focus: Spot | null = null;
  private hover: Spot | null = null;
  private pinIds = new Set<string>();
  private flight: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3;
    orb?: { s0: THREE.Spherical; s1: THREE.Spherical }; soft?: boolean } | null = null;   // orb: swing round the target (turn / zoom buttons); soft: a slow, gentle glide
  private intro: THREE.Vector3 | null = null;   // the opening glide ends here
  private frame = 0;
  private needsRender = true;
  private shadowDirty = true;
  private dragging = false;
  private ro: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private behind = new Set<string>();   // spots with a wall or roof between them and the camera (checked when the view settles)
  private behindTimer = 0;
  private behindKey = '';   // floor + walls + garden the behind-check was made for; until it's redone, dots wait
  private size = { w: 1, h: 1 };   // kept from resize, so drawing the dots never asks the page for its layout
  private down: { x: number; y: number; t: number } | null = null;
  private offs = new Map<string, THREE.Material>();
  private disposed = false;
  private pointers = new Set<number>();
  private multi = false;
  private spotList: { id: string; object: string; view?: { from?: 'N' | 'S' | 'E' | 'W'; el?: number; near?: number } }[] = [];
  private slow = 0;
  private inkMat = makeShellMat();
  private look: Look = appLook('ink');
  private screen: ScreenLines | null = null;
  private frameTimes: number[] = [];
  private lastFrame = 0;
  private cutMemo = new Map<THREE.Object3D | string, boolean>();   // last cutaway call per wall, for the dead zone
  private held = new Set<string>();   // slide keys being held down
  private fast = false;
  private lift: { t0: number; dur: number; dy: number; done: number } | null = null;
  private base = '';
  private lazyParts: Part[] = [];
  private estate: THREE.Group | null = null;   // the castle estate, once loaded
  private estateTwin: THREE.Group | null = null;   // the second plane tree, in front of the Schloss
  private estateLoad: Promise<void> | null = null;
  private wide = false;   // camera may go as far as the whole estate (stays on during the glide home)
  private narrowAfter = false;   // "Back home": back to the house's own limits once the glide is over

  private el: HTMLElement;

  constructor(el: HTMLElement) {
    this.el = el;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    // no smoothing on the canvas itself: the lines pass draws the house into its own (smoothed) picture and only
    // copies that to the screen, so canvas smoothing would cost memory for nothing (review, Dec 4). The line
    // lab (?lab) keeps it, for its looks that draw straight to the screen.
    const lab = new URLSearchParams(location.search).has('lab');
    this.renderer = new THREE.WebGLRenderer({ antialias: lab, alpha: true, powerPreference: 'high-performance' });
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
    // pinch zooms towards your fingers on a phone (like a map); mouse wheel keeps zooming to the middle.
    // Listening on the parent in the capture phase runs this before the controls see the event.
    el.addEventListener('pointerdown', e => { c.zoomToCursor = e.pointerType === 'touch'; }, { capture: true });
    el.addEventListener('wheel', () => { c.zoomToCursor = false; }, { capture: true, passive: true });
    // pressing the wheel shouldn't start the browser's own auto-scroll (Windows)
    el.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });

    this.scene.add(this.hemi);
    this.sun.castShadow = true;
    const big = !coarse && this.renderer.capabilities.maxTextureSize >= 8192;
    this.sun.shadow.mapSize.set(big ? 4096 : 2048, big ? 4096 : 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.045;
    this.scene.add(this.sun, this.sun.target, this.house);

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
    this.base = base;
    this.lazyParts = manifest.parts.filter(p => p.lazy);   // only when asked for (the estate)
    const first = manifest.parts.filter(p => p.wait !== false && !p.lazy);
    const later = manifest.parts.filter(p => p.wait === false && !p.lazy);
    const total = first.reduce((a, p) => a + p.bytes, 0) || 1;
    const got = new Map<string, number>();
    const report = () => onProgress(Math.min(0.92, ([...got.values()].reduce((a, b) => a + b, 0) / total) * 0.92));
    // everything the first screen needs downloads side by side
    const bufs = await Promise.all(first.map(p => this.fetchWithProgress(base + p.file, n => { got.set(p.name, n); report(); })));
    if (this.disposed) return;
    for (const buf of bufs) await this.addPart(loader, buf);
    onProgress(0.97);
    this.afterLoad();
    // Warm up the shaders before the curtain lifts, so the first spin doesn't stutter. With lines on, the house
    // is drawn into the lines' own picture, and three builds those shaders a bit differently from ones drawn
    // straight to the screen, so warm up the ones it will really use (review, Dec 4). Then draw the first
    // frame once, shadows and all: the curtain lifts on a finished picture.
    await (this.screen && this.look.mode === 'screen'
      ? this.screen.warm(this.renderer, this.scene, this.camera)
      : this.renderer.compileAsync(this.scene, this.camera)).catch(() => {});
    if (this.disposed) return;
    if (this.screen || this.look.mode !== 'screen') {   // (no lines picture yet if the view had no size so far)
      this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false;
      this.draw();
    }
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
    this.collectMovers();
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
      o.traverse(k => { if ((k as THREE.Mesh).isMesh && !k.userData.ghost && !k.userData.ink) meshes.push(k as THREE.Mesh); });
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
    if (this.look.mode === 'shell') this.inkUp();   // the outline twins are only for the 'shell' lines (line lab)
    this.flatOffsets(this.look.mode !== 'shell' || this.look.tidy, true);   // new pieces just arrived
    this.shadowDirty = true;
    this.apply();
  }

  // every piece that the floor / wall / garden buttons show or hide on its own
  private toggles() {
    const t = new Set<THREE.Object3D>();
    const add = (o?: THREE.Object3D) => { if (o) t.add(o); };
    for (const n of ['Level_UF', 'Level_Attic', 'Roof', 'Garden', 'Garden_Plants', 'Lot', 'Tree_Plane_trunk']) add(this.get(n));
    for (const r of ROOFS) add(this.get(r.name));
    for (const w of WALLS) { add(this.get(w.full)); add(this.get(w.stub)); }
    for (const w of this.inWalls) { add(w.full); add(w.stub); }
    return t;
  }

  private inkUp() {
    const t = this.toggles(), crown = new Set(this.crowns.flatMap(c => c.meshes));
    const groups = new Map<THREE.Object3D, THREE.Mesh[]>();
    const solo: THREE.Mesh[] = [];
    this.house.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.inked || mesh.userData.ink || mesh.userData.ghost) return;
      mesh.userData.inked = true;
      if (Array.isArray(mesh.material) || (mesh.material as THREE.Material).transparent || !inkNormals(mesh.geometry)) return;
      if (crown.has(mesh) || this.moverOf(mesh)) { solo.push(mesh); return; }   // tree crowns fade, doors swing: own twin
      let root: THREE.Object3D = mesh;
      while (root !== this.house && !t.has(root)) root = root.parent!;
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root)!.push(mesh);
    });
    for (const [root, meshes] of groups) root.add(this.inkMesh(this.mergeInk(root, meshes)));
    for (const mesh of solo) {
      const ink = this.inkMesh(this.mergeInk(mesh, [mesh]));
      ink.renderOrder = mesh.renderOrder;
      mesh.add(ink);
      mesh.userData.inkTwin = ink;
    }
  }

  private inkMesh(g: THREE.BufferGeometry) {
    const ink = new THREE.Mesh(g, this.inkMat);
    ink.userData.prepped = ink.userData.inked = ink.userData.ink = true;
    ink.raycast = () => {};   // never picked by a tap
    ink.matrixAutoUpdate = false;   // sits exactly on its piece
    return ink;
  }

  // the meshes' shapes baked into the root's own space, with their corner directions
  private mergeInk(root: THREE.Object3D, meshes: THREE.Mesh[]) {
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m4 = new THREE.Matrix4(), nm = new THREE.Matrix3();
    let nv = 0, ni = 0;
    for (const k of meshes) { const c = k.geometry.getAttribute('position').count; nv += c; ni += k.geometry.index?.count ?? c; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let v0 = 0, i0 = 0;
    for (const k of meshes) {
      const g = k.geometry, p = g.getAttribute('position'), n = inkNormals(g)!;
      m4.multiplyMatrices(inv, k.matrixWorld); nm.getNormalMatrix(m4);
      materialColour(k.material as THREE.Material, _c0);   // for lines that take the thing's own colour
      for (let i = 0; i < p.count; i++) {
        _a.fromBufferAttribute(p, i).applyMatrix4(m4); _a.toArray(pos, (v0 + i) * 3);
        _b.fromArray(n, i * 3).applyMatrix3(nm).normalize(); _b.toArray(nor, (v0 + i) * 3);
        _c0.toArray(col, (v0 + i) * 3);
      }
      if (g.index) for (let j = 0; j < g.index.count; j++) idx[i0 + j] = g.index.getX(j) + v0;
      else for (let j = 0; j < p.count; j++) idx[i0 + j] = v0 + j;
      v0 += p.count; i0 += g.index?.count ?? p.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('inkNormal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('inkCol', new THREE.BufferAttribute(col, 3));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    out.computeBoundingSphere();
    return out;
  }

  private offsetMat(m: THREE.Material, k: number) {   // a copy of m pushed back k steps in depth ties
    if (!k) return m;
    const key = m.uuid + ':' + k;
    if (!this.offs.has(key)) { const c = m.clone(); c.polygonOffset = true; c.polygonOffsetFactor = k; c.polygonOffsetUnits = 2 * k; this.offs.set(key, c); }
    return this.offs.get(key)!;
  }

  get(n: string) { return this.names.get(n); }

  // ---------- spots (findable storage places) ----------
  registerSpots(list: { id: string; object: string; view?: { from?: 'N' | 'S' | 'E' | 'W'; el?: number; near?: number } }[]): SpotInfo[] {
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
        if (!mesh.isMesh || mesh.userData.ink) return;
        this.meshOwner.set(mesh, s.id);
        const arr = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const own = arr.map(mm => {
          const c = (mm as THREE.MeshStandardMaterial).clone();
          if (c.emissive) { c.userData.e0 = c.emissive.clone(); c.userData.ei0 = c.emissiveIntensity; }
          mats.push(c); return c;
        });
        mesh.material = Array.isArray(mesh.material) ? own : own[0];
      });
      const mark = new THREE.Vector3(centre.x, box.max.y, centre.z);   // the dot sits on top of it
      this.spots.set(s.id, { id: s.id, obj, box, centre, mark, level, indoor, wall, front, mats, el: s.view?.el, near: s.view?.near });
      out.push({ id: s.id, level, indoor, found: true });
    }
    return out;
  }

  /** Light up a spot (and fly to it). `near`: "Look inside", so close that it fills the view. */
  focusSpot(id: string | null, fly = true, near = false) {
    const s = id ? this.spots.get(id) ?? null : null;
    this.focus = s;
    this.glow();
    if (!s) { this.apply(); this.invalidate(); return; }
    // indoors: show its floor with the walls cut away; in the attic, take the roof off so the eaves are clear
    if (s.indoor) { this.state.level = s.level; this.state.walls = s.level === 2 ? 'down' : 'cut'; }
    if (fly) {
      // the attic is low and open (roof off, beams out of the way): come in closer and lower, so the drawer
      // fills the view and you see its front, not the whole attic from above (review, Dec 4)
      const attic = s.indoor && s.level === 2;
      const deg = s.el ?? (attic ? 40 : s.indoor ? 50 : 34);
      // looking inside: lower, so you see into it and not only its top (never closer than the camera may go)
      const el = THREE.MathUtils.degToRad(!near ? deg : s.near ?? (s.el === undefined ? Math.min(deg, attic ? 32 : 38) : deg));
      const tall = this.camera.aspect < 0.8 ? 1.35 : 1;   // phones: step back a bit to keep the room around it
      const size = s.box.getSize(new THREE.Vector3()).length();
      const dist = near ? Math.max(this.controls.minDistance + 0.5, size * 2.2) * tall
        : Math.max(attic ? 12.5 : 18, size * 3) * tall;
      // looking inside: from the side its doors and drawers open to
      const front = (near && id && this.openFace(id)) || s.front;
      const dir = new THREE.Vector3(front.x * Math.cos(el), Math.sin(el), front.z * Math.cos(el));
      const t1v = s.centre.clone(), p1 = s.centre.clone().addScaledVector(dir, dist);
      // the find card covers part of the screen: slide the view so the spot sits in the middle of what's left
      const { right, bottom, top } = this.insets;
      if (right || bottom || top) {
        const mpp = (2 * dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / (this.el.clientHeight || 1);   // metres per pixel there
        const side = new THREE.Vector3().crossVectors(_a.copy(dir).negate(), _b.set(0, 1, 0)).normalize();
        const up = new THREE.Vector3().crossVectors(side, _a.copy(dir).negate()).normalize();
        const off = side.multiplyScalar((right / 2) * mpp).addScaledVector(up, -((bottom - top) / 2) * mpp);
        t1v.add(off); p1.add(off);
      }
      this.flight = { t0: performance.now(), dur: 950, p0: this.camera.position.clone(), t0v: this.controls.target.clone(), t1v, p1 };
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

  // Pins you dropped yourself: spots with no furniture, just a point. Replaces the last list.
  setPins(list: PinDef[]): SpotInfo[] {
    for (const id of this.pinIds) this.spots.delete(id);
    this.pinIds.clear();
    for (const p of list) {
      const centre = new THREE.Vector3(...p.pos);
      const indoor = centre.x > FOOT.x0 && centre.x < FOOT.x1 && centre.z > FOOT.z0 && centre.z < FOOT.z1;
      const front = indoor ? new THREE.Vector3(CENTRE.x - centre.x, 0, CENTRE.z - centre.z) : new THREE.Vector3(centre.x - CENTRE.x, 0, centre.z - CENTRE.z);
      if (front.lengthSq() < 0.01) front.set(-1, 0, 1);
      front.normalize();
      const box = new THREE.Box3().setFromCenterAndSize(centre, new THREE.Vector3(1.4, 1, 1.4));
      this.spots.set(p.id, { id: p.id, box, centre, mark: centre.clone(), level: p.level, indoor, front, mats: [] });
      this.pinIds.add(p.id);
    }
    if (this.focus && !this.spots.has(this.focus.id)) this.focus = null;
    this.invalidate();
    return list.map(p => { const s = this.spots.get(p.id)!; return { id: p.id, level: s.level, indoor: s.indoor, found: true }; });
  }

  // Where each spot's dot goes on screen. A dot shows when you can see that floor with its walls open
  // (indoors), or the garden is on (outside), and it's in front of the camera.
  screenSpots(out = new Map<string, ScreenSpot>()) {
    const { w, h } = this.size, st = this.state, fresh = this.behindKey === this.viewKey();
    for (const s of this.spots.values()) {
      let on = s.indoor ? s.level === st.level && st.walls !== 'up' : st.garden !== 'off';
      if (on && s.obj && !this.isShown(s.obj)) on = false;
      if (on && s.id !== this.focus?.id && (!fresh || this.behind.has(s.id))) on = false;   // the open one always shows
      if (on && this.estate?.visible && s.id !== this.focus?.id) on = false;   // seen from the whole estate they'd be a blur
      _a.copy(s.mark).project(this.camera);
      if (_a.z > 1) on = false;
      const o = out.get(s.id);
      const x = (_a.x + 1) / 2 * w, y = (1 - _a.y) / 2 * h;
      if (o) { o.x = x; o.y = y; o.on = on; } else out.set(s.id, { x, y, on });
    }
    return out;
  }

  /** The dots were just switched on (or a search lit some up) while nothing moved: the wall check was last made
   *  for another view, so make it again now, not only after the next drawn frame (code review, Dec 5). */
  recheckDots() {
    if (this.disposed) return;
    clearTimeout(this.behindTimer);
    this.behindTimer = window.setTimeout(() => this.checkBehind(), 30);
  }

  // Which dots sit behind something solid (a wall, the roof, the house seen from the street). One ray per dot
  // that could show, run once the view has stopped moving, so turning the house costs nothing extra.
  private checkBehind() {
    this.behindTimer = 0;
    if (this.disposed) return;
    const st = this.state, cam = this.camera.position, ray = this.raycaster, before = this.behind.size;
    let changed = false;
    const next = new Set<string>();
    // what can hide a dot: only the solid pieces on show right now (hidden floors, see-through glass and a faded
    // tree don't count), collected once, so the rays skip everything else (review, Dec 4)
    let solid: THREE.Mesh[] | null = null;
    for (const s of this.spots.values()) {
      const on = s.indoor ? s.level === st.level && st.walls !== 'up' : st.garden !== 'off';
      if (!on || (s.obj && !this.isShown(s.obj))) continue;
      if (!solid) {
        const list: THREE.Mesh[] = [];
        this.house.traverseVisible(o => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh || mesh.userData.ghost || mesh.userData.ink) return;
          const m = mesh.material as THREE.Material;
          if (!(m.transparent && m.opacity < 0.5)) list.push(mesh);
        });
        solid = list;
      }
      const dist = cam.distanceTo(s.mark);
      ray.set(cam, _b.subVectors(s.mark, cam).normalize());
      ray.far = Math.max(0, dist - 0.3);   // the surface a dot sits on doesn't count
      for (const h of ray.intersectObjects(solid, false)) {
        const o = h.object as THREE.Mesh;
        let own = false;
        for (let k: THREE.Object3D | null = o; k && k !== this.house; k = k.parent) if (this.meshOwner.get(k) === s.id) { own = true; break; }
        if (!own) next.add(s.id);
        break;
      }
    }
    ray.far = Infinity;
    const key = this.viewKey();
    if (key !== this.behindKey) { this.behindKey = key; changed = true; }
    if (next.size !== before) changed = true;
    else for (const id of next) if (!this.behind.has(id)) { changed = true; break; }
    this.behind = next;
    if (changed) this.onFrame?.();
  }

  private viewKey() { const st = this.state; return `${st.level}${st.walls}${st.garden}`; }

  // ---------- Sims-style controls ----------
  setLevel(l: number) {
    const to = Math.max(0, Math.min(2, l)) as Level;
    if (to !== this.state.level) this.liftTo(to);
    this.state.level = to; this.apply(); this.emit();
  }
  // glide the view up / down to the floor's height, only when zoomed in (far out, the whole house fits anyway)
  private liftTo(l: Level) {
    const t = this.controls.target;
    if (this.camera.position.distanceTo(t) > LIFT_NEAR) return;
    const dy = FLOOR_Y[l] - t.y;
    if (Math.abs(dy) < 0.2) return;
    this.lift = { t0: performance.now(), dur: 450, dy, done: 0 };
    this.kick();
  }
  // keyboard slide: App passes key presses here (e.code, so WASD works on any keyboard layout)
  hold(code: string, down: boolean, fast = false) {
    if (!(code in SLIDE_KEYS)) return false;
    if (down) this.held.add(code); else this.held.delete(code);
    this.fast = fast;
    if (down) { this.flight = null; this.kick(); }
    return true;
  }
  releaseAll() { this.held.clear(); }
  setWalls(w: Walls) { this.state.walls = w; this.apply(); this.emit(); }
  stepWalls(d: number) { const o: Walls[] = ['up', 'cut', 'down']; const i = o.indexOf(this.state.walls) + d; if (i >= 0 && i < 3) this.setWalls(o[i]); }
  cycleLook() { this.setLook(appLook(this.state.look === 'ink' ? 'blueprint' : 'ink')); }
  cycleGarden() { this.state.garden = ({ all: 'ground', ground: 'off', off: 'all' } as const)[this.state.garden]; this.apply(); this.emit(); }
  setSun(x: number) { this.state.sun = Math.max(0, Math.min(SUNS.length - 1, x)); this.placeSun(); this.invalidate(); this.emit(); }
  // wheel buttons: turn 45 degrees round what you're looking at, or step in / out
  turn(dir: 1 | -1) { this.swing(s => { s.theta += dir * Math.PI / 4; }); }
  zoom(dir: 1 | -1) {
    const c = this.controls;
    this.swing(s => { s.radius = THREE.MathUtils.clamp(s.radius * (dir > 0 ? 0.72 : 1 / 0.72), c.minDistance, c.maxDistance); });
  }
  private swing(change: (s: THREE.Spherical) => void) {
    const t = this.controls.target, f = this.flight;
    const s0 = new THREE.Spherical().setFromVector3(_a.copy(this.camera.position).sub(t));
    const s1 = f?.orb ? f.orb.s1.clone() : s0.clone();   // pressed again mid-swing: carry on from where it was heading
    change(s1);
    this.flight = { t0: performance.now(), dur: 420, p0: this.camera.position.clone(), p1: this.camera.position.clone(), t0v: t.clone(), t1v: t.clone(), orb: { s0, s1 } };
    this.kick();
  }
  toggleMove() { this.state.move = !this.state.move; this.dragMode(); this.emit(); }
  // What a plain drag does: spin + tilt (default, works on a trackpad alone), or slide when Move (M) is on.
  // Right drag and two fingers always slide; Shift / Cmd + drag does the other one. (Mimi tried Sims-style
  // left-drag-moves on Dec 3 and went back: without a mouse wheel you couldn't tilt.)
  private dragMode() {
    const mv = this.state.move;
    this.controls.mouseButtons.LEFT = mv ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    this.controls.touches.ONE = mv ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
  }

  // The start view, walls up and roof on: the door side from its front-left corner (north-west), with the
  // patio and the gravel in front, like Mimi's screenshot (Dec 4). It opens a little further out and glides in
  // in (1.5 s) as the curtain lifts, so it feels alive (not when the phone asks for less motion).
  // where the start view looks from: which way (v) and how far (r) from the middle of the house
  private homePose() {
    const az = THREE.MathUtils.degToRad(135), el = THREE.MathUtils.degToRad(30);
    // far enough that the whole house and garden fit the width, also on a tall phone screen (a phone gets less
    // margin round it, so the house isn't small under the big tree: review, Dec 4)
    const half = this.camera.aspect < 0.8 ? 8.6 : 12.5;
    const r = Math.max(60, half / (Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect));
    const v = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), -Math.cos(el) * Math.sin(az));
    return { v, r };
  }

  private homeView() {
    const c = this.controls;
    c.enableDamping = false; c.update(); c.enableDamping = true;   // drop any leftover spin / slide
    const { v, r } = this.homePose();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.intro = still ? null : CENTRE.clone().addScaledVector(v, r);
    this.camera.position.copy(CENTRE).addScaledVector(v, still ? r : r * 1.14);
    c.target.copy(CENTRE);
    c.update();
  }

  /** The opening glide in, as the curtain lifts (any drag or button stops it). The app calls this once
   *  everything after loading is done, so nothing else competes with it for frames. */
  startIntro() {
    if (!this.intro || this.disposed) return;
    const t = this.controls.target;
    // t0 -1: the clock starts on the first frame it's drawn, so a slow first frame can't make it jump ahead
    this.flight = { t0: -1, dur: 1500, p0: this.camera.position.clone(), p1: this.intro, t0v: t.clone(), t1v: t.clone(), soft: true };
    this.intro = null;
    this.kick();
  }

  // ---------- the castle estate round the house (Mimi, Dec 4) ----------
  /** On: load the estate the first time (onProgress 0..1), then glide up and out over the whole walled lot.
   *  Off: glide back to the start view; the estate goes away once you're home. */
  async setEstate(on: boolean, onProgress?: (frac: number) => void) {
    if (!on) {
      if (this.state.estate !== 'on') return;
      this.state.estate = 'off'; this.emit();
      // the estate goes at once (like the garden button), then the glide home; the camera keeps its room to
      // move until it's there, so nothing jumps
      this.showEstate(false);
      this.narrowAfter = true;
      const { v, r } = this.homePose();
      this.arcTo(CENTRE, v, r);
      return;
    }
    if (this.state.estate !== 'off' || !this.state.ready) return;
    this.state.estate = 'loading'; this.emit();
    try {
      if (!this.estate) await (this.estateLoad ??= this.loadEstate(onProgress));
    } catch (e) {
      this.estateLoad = null;
      this.state.estate = 'off'; this.emit();
      throw e;
    }
    if (this.disposed || this.state.estate !== 'loading') return;
    this.narrowAfter = false;
    // the whole house, roof on, garden and all
    this.focus = null; this.glow();
    this.state.level = 2; this.state.walls = 'up'; this.state.garden = 'all';
    this.showEstate(true);
    // build its shaders before the glide, so the glide doesn't stutter on the first frames
    await (this.screen && this.look.mode === 'screen'
      ? this.screen.warm(this.renderer, this.scene, this.camera)
      : this.renderer.compileAsync(this.scene, this.camera)).catch(() => {});
    if (this.disposed) return;
    this.state.estate = 'on'; this.emit();
    // the whole walled lot from the lane side, the Schloss at the back. Tall phone screens look more from above.
    const phone = this.camera.aspect < 0.8;
    const half = phone ? 42 : 50;
    const r = Math.min(360, Math.max(90, half / (Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * Math.min(1.6, this.camera.aspect))));
    const az = THREE.MathUtils.degToRad(-24), el = THREE.MathUtils.degToRad(phone ? 52 : 40);
    this.arcTo(LOT_AT, new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)), r);
  }

  // a slow glide that swings round and up (or down) while it moves to look at something else
  private arcTo(at: THREE.Vector3, dir: THREE.Vector3, r: number) {
    const t = this.controls.target;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.flight = null;
      t.copy(at); this.camera.position.copy(at).addScaledVector(dir, r);
      const c = this.controls; c.enableDamping = false; c.update(); c.enableDamping = true;
      this.apply(); this.invalidate();
      return;
    }
    const s0 = new THREE.Spherical().setFromVector3(_a.copy(this.camera.position).sub(t));
    const s1 = new THREE.Spherical().setFromVector3(_a.copy(dir).multiplyScalar(r));
    s1.theta = s0.theta + Math.atan2(Math.sin(s1.theta - s0.theta), Math.cos(s1.theta - s0.theta));   // the short way round
    this.flight = { t0: -1, dur: 2200, p0: this.camera.position.clone(), p1: this.camera.position.clone(), t0v: t.clone(), t1v: at.clone(), orb: { s0, s1 }, soft: true };
    this.kick();
  }

  private async loadEstate(onProgress?: (frac: number) => void) {
    const p = this.lazyParts.find(x => x.name === 'estate');
    if (!p) throw new Error('This model has no estate');
    const buf = await this.fetchWithProgress(this.base + p.file, n => onProgress?.(Math.min(0.95, (n / (p.bytes || 1)) * 0.95)));
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, '');
    if (this.disposed) return;
    const g = new THREE.Group();
    g.name = 'EstateView'; g.visible = false;
    g.add(gltf.scene);
    // pieces named like the house's own materials use those: same look, nothing in memory twice. (Not the ones a
    // spot or a tree crown has its own copy of: those light up or fade.)
    const mats = new Map<string, THREE.Material>();
    this.house.traverse(o => {
      const mesh = o as THREE.Mesh, m = mesh.material as THREE.Material | undefined;
      if (!mesh.isMesh || !m || Array.isArray(m) || !m.name || mats.has(m.name)) return;
      if (this.meshOwner.has(mesh) || o.userData.ownMat || o.userData.ghost || o.userData.ink) return;
      mats.set(m.name, m);
    });
    g.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = !/^Estate_Ground/.test(mesh.name) && !/^Estate_Ground/.test(mesh.parent?.name ?? '');
      mesh.receiveShadow = true;
      const m = mesh.material as THREE.MeshStandardMaterial;
      if (!m || Array.isArray(m)) return;
      if (m.name && mats.has(m.name)) { mesh.material = mats.get(m.name)!; return; }
      if (m.map) m.map.anisotropy = 4;
      if (m.name === 'est_shutter' && m.map) { m.map.magFilter = THREE.NearestFilter; m.map.colorSpace = THREE.SRGBColorSpace; }
    });
    // The second plane tree: our tree, mirrored across the gate (the two stand side by side in front of the Schloss).
    const trunk = this.get('Tree_Plane_trunk'), crown = this.get('Tree_Plane_crown');
    if (trunk && crown) {
      const twinG = new THREE.Group();
      const mirror = new THREE.Matrix4().makeTranslation(60.5, 0, -1).multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
      const twin = (src: THREE.Object3D) => {
        const t = src.clone(true);
        const drop: THREE.Object3D[] = [];
        t.traverse(k => { if (k.userData.ghost || k.userData.ink) drop.push(k); delete k.userData.inkTwin; delete k.userData.crown; });
        for (const k of drop) k.removeFromParent();
        t.matrixAutoUpdate = false;
        t.matrix.copy(mirror).multiply(src.matrixWorld);
        twinG.add(t);
        return t;
      };
      const t2 = twin(trunk), c2 = twin(crown);
      g.add(twinG);
      g.updateMatrixWorld(true);
      const meshes: THREE.Mesh[] = [];
      c2.traverse(k => { if ((k as THREE.Mesh).isMesh) meshes.push(k as THREE.Mesh); });
      for (const k of meshes) {   // its own leaves, solid to start with (ours may be see-through right now)
        const m = (k.material as THREE.Material).clone();
        m.transparent = false; m.opacity = 1; m.depthWrite = true;
        k.material = m; k.renderOrder = 0; k.visible = true; k.castShadow = true;
      }
      t2.traverse(k => { k.visible = true; });
      const ghosts = meshes.map(k => {
        const gh = new THREE.Mesh(k.geometry, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
        gh.renderOrder = 1; gh.visible = false; gh.userData.ghost = true;
        k.add(gh);
        return gh;
      });
      const sphere = new THREE.Box3().setFromObject(c2).getBoundingSphere(new THREE.Sphere());
      this.crowns.push({ obj: c2, meshes, ghosts, sphere, faded: 0, trunk: t2 });
      this.estateTwin = twinG;
    }
    this.scene.add(g);
    g.updateMatrixWorld(true);
    this.estate = g;
    onProgress?.(1);
  }

  private showEstate(on: boolean) {
    if (!this.estate) return;
    this.estate.visible = on;
    if (on) this.setWide(true);
    this.shadowDirty = true;
    this.apply();
  }

  // how far out the camera may go and how far it sees: the whole estate, or the house and garden
  private setWide(on: boolean) {
    this.wide = on;
    this.controls.maxDistance = on ? 400 : 170;
    this.camera.near = on ? 1 : 0.5; this.camera.far = on ? 900 : 400;
    this.camera.updateProjectionMatrix();
  }

  private emit() { this.onState?.({ ...this.state }); }

  private vis(o: THREE.Object3D | undefined, v: boolean) {
    if (o && o.visible !== v) { o.visible = v; this.shadowDirty = true; }
  }

  private placeSun() {
    const x = this.state.sun, i = Math.min(Math.floor(x), SUNS.length - 2), k = x - i, s0 = SUNS[i], s1 = SUNS[i + 1];
    const mix = (a: number, b: number) => a + (b - a) * k;
    const s = { az: mix(s0.az, s1.az), el: mix(s0.el, s1.el), k: mix(s0.k, s1.k), h: mix(s0.h, s1.h) };
    const a = THREE.MathUtils.degToRad(s.az), e = THREE.MathUtils.degToRad(s.el);
    const px = Math.sin(a) * EAST[0] + Math.cos(a) * NORTH[0], py = Math.sin(a) * EAST[1] + Math.cos(a) * NORTH[1];
    const dir = new THREE.Vector3(px * Math.cos(e), Math.sin(e), -py * Math.cos(e));
    const garden = this.state.garden !== 'off', lot = !!this.estate?.visible;
    // with the estate on, the shadows cover the whole walled lot (a bit softer up close)
    const c = lot ? LOT_C : garden ? PATCH_C : CENTRE, half = lot ? 52 : garden ? 30 : 16;
    const pos = c.clone().addScaledVector(dir, lot ? 140 : 100);
    if (!pos.equals(this.sun.position)) this.shadowDirty = true;
    this.sun.position.copy(pos);
    this.sun.target.position.copy(c);
    this.sun.target.updateMatrixWorld();
    this.sun.color.copy(_c0.setHex(s0.col, THREE.LinearSRGBColorSpace).lerp(_c1.setHex(s1.col, THREE.LinearSRGBColorSpace), k));
    this.sun.intensity = 0.95 * s.k * LIGHT_K;
    this.hemi.color.copy(_c0.setHex(s0.sky, THREE.LinearSRGBColorSpace).lerp(_c1.setHex(s1.sky, THREE.LinearSRGBColorSpace), k));
    this.hemi.groundColor.setHex(0xcdbfa8, THREE.LinearSRGBColorSpace);
    this.hemi.intensity = s.h * LIGHT_K;
    const sc = this.sun.shadow.camera;
    sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.near = lot ? 60 : 40; sc.far = lot ? 240 : 170;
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
        if (k.userData.inkTwin) k.userData.inkTwin.visible = !on;
      }
      for (const g of c.ghosts) g.visible = on;
      this.vis(c.trunk ?? this.get('Tree_Plane_trunk'), mode !== 2);
    }
  }

  private isShown(o: THREE.Object3D) {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }

  apply(full = true) {
    const st = this.state;
    const garden = this.get('Garden'), lot = !!this.estate?.visible;
    // the estate's ground has a hole where the garden patch is, so with the estate on the patch always shows
    this.vis(garden, st.garden !== 'off' || lot);
    this.vis(this.get('Garden_Plants'), st.garden === 'all');
    this.vis(this.get('Lot'), !lot && (st.garden === 'off' || !garden));
    this.vis(this.estateTwin ?? undefined, st.garden === 'all');
    if (full) this.placeSun();
    this.fadeTrees();
    const top = (['GF', 'UF', null] as const)[st.level];   // whose walls the wall buttons move (none on the attic)
    const attic = st.level === 2;
    this.vis(this.get('Level_UF'), st.level >= 1);
    this.vis(this.get('Level_Attic'), attic);
    this.vis(this.get('Roof'), attic && st.walls !== 'down');
    // something found in the attic: the roof beams step aside so they don't cross the drawer (back when it closes)
    this.vis(this.get('Attic_Trusses'), !(attic && st.walls === 'down' && this.focus?.indoor && this.focus.level === 2));
    const cam = this.camera.position, tg = this.controls.target;
    const camDir = _b.subVectors(cam, tg).setY(0).normalize();   // which way you look, flat on the ground
    // half roof: hide the slopes facing you, keep the back ones (attic stays readable)
    for (const r of ROOFS) this.vis(this.get(r.name), !(attic && st.walls === 'cut' && this.cutSide(r.name, r.nx * camDir.x + r.nz * camDir.z)));
    for (const w of WALLS) {
      let down = false;
      if (w.fl === top && st.walls === 'down') down = true;
      if (w.fl === top && st.walls === 'cut') down = this.cutSide(w.full, w.nx * camDir.x + w.nz * camDir.z);
      this.vis(this.get(w.full), !down);
      this.vis(this.get(w.stub), down);
    }
    // inside walls: Down drops them all; Cutaway drops only the ones between you and what you're looking at
    for (const w of this.inWalls) {
      let down = w.fl === top && st.walls === 'down';
      if (w.fl === top && st.walls === 'cut') {
        const a = (cam.x - w.c.x) * w.n.x + (cam.z - w.c.z) * w.n.z, b = (tg.x - w.c.x) * w.n.x + (tg.z - w.c.z) * w.n.z;
        // a: how far round you are from looking along the wall (as a sine); b: how far what you look at is from it, in metres
        const sa = a / (Math.hypot(cam.x - w.c.x, cam.z - w.c.z) || 1);
        const was = this.cutMemo.get(w.full) ?? false;
        down = Math.abs(sa) < DEAD || Math.abs(b) < DEAD_M ? was : a * b < 0;
        this.cutMemo.set(w.full, down);
      }
      this.vis(w.full, !down);
      this.vis(w.stub, down);
    }
    // the wall a found thing hangs on stays up, so the thing stays visible
    if (this.focus?.wall) { this.vis(this.focus.wall.full, true); this.vis(this.focus.wall.stub, false); }
    this.invalidate();
  }

  // outside walls and roof slopes: drop when they face you, but near edge-on keep what they were doing
  private cutSide(key: THREE.Object3D | string, facing: number) {
    const was = this.cutMemo.get(key) ?? false;
    const now = facing > DEAD ? true : facing < -DEAD ? false : was;
    this.cutMemo.set(key, now);
    return now;
  }

  // ---------- doors and drawers ----------
  private collectMovers() {
    const fresh: Mover[] = [];
    this.house.traverse(o => {
      const u = o.userData as { move?: string; axis?: number[]; dir?: number[]; angle?: number; dist?: number };
      if (this.movers.has(o) || (u.move !== 'swing' && u.move !== 'slide')) return;
      const slide = u.move === 'slide', v = slide ? u.dir : u.axis, amt = slide ? u.dist : u.angle;
      if (!Array.isArray(v) || v.length !== 3 || typeof amt !== 'number') return;
      const m: Mover = {
        obj: o, slide, axis: new THREE.Vector3(v[0], v[1], v[2]).normalize(),
        amount: slide ? amt : THREE.MathUtils.degToRad(amt),
        restQ: o.quaternion.clone(), restP: o.position.clone(), t: 0, to: 0,
        box: new THREE.Box3().setFromObject(o).expandByScalar(-0.005), path: null, doors: [], inside: [], wait: 0,
      };
      if (slide && o.parent) {   // the space a drawer slides through, from shut to all the way out
        const out = m.axis.clone().multiplyScalar(amt).applyMatrix3(new THREE.Matrix3().setFromMatrix4(o.parent.matrixWorld));
        m.path = m.box.clone().union(m.box.clone().translate(out));
      }
      this.movers.set(o, m);
      fresh.push(m);
    });
    // A drawer behind doors (the wardrobe, Mimi Dec 4): a door is in front of it if it stands in the drawer's way out.
    // Then opening the drawer opens those doors first, and shutting a door shuts the drawers behind it first.
    for (const a of fresh) for (const b of this.movers.values()) {
      const [dr, door] = a.slide ? [a, b] : [b, a];
      if (dr === door || !dr.slide || door.slide || !dr.path?.intersectsBox(door.box) || dr.doors.includes(door)) continue;
      dr.doors.push(door); door.inside.push(dr);
    }
  }
  // Open or shut one door or drawer, minding what's in the way: the doors in front of a drawer swing open first
  // (the drawer waits until they're most of the way), and a door waits for the drawers behind it to go back in.
  private moveTo(m: Mover, to: 0 | 1) {
    if (m.to === to) return;
    let wait = 0;
    for (const o of to ? m.doors : m.inside) {
      if (o.to !== to) { o.to = to; o.wait = 0; this.moving.add(o); }
      wait = Math.max(wait, (to ? 1 - o.t : o.t) * OPEN_SECS * 0.75);
    }
    m.to = to; m.wait = wait;
    this.moving.add(m);
  }
  private moverOf(o: THREE.Object3D): Mover | null {
    for (let k: THREE.Object3D | null = o; k && k !== this.house; k = k.parent) { const m = this.movers.get(k); if (m) return m; }
    return null;
  }
  private toggle(m: Mover) {
    this.moveTo(m, m.to ? 0 : 1);
    this.kick();
  }
  // every door and drawer of one storage spot (for "Open" / "Close" in its menu)
  private spotMovers(id: string): Mover[] {
    const out: Mover[] = [], o = this.spots.get(id)?.obj;
    o?.traverse(k => { const m = this.movers.get(k); if (m) out.push(m); });
    return out;
  }
  /** Which way a spot's doors and drawers face (the way they open), along x or z; null if it has none. */
  openFace(id: string): THREE.Vector3 | null {
    const s = this.spots.get(id);
    if (!s) return null;
    const sum = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3(), ax = new THREE.Vector3(), sz = new THREE.Vector3();
    for (const m of this.spotMovers(id)) {
      m.box.getCenter(c);
      if (m.path) { sum.add(m.path.getCenter(p).sub(c).setY(0).normalize()); continue; }   // a drawer: the way it slides out
      // a door: the way its middle swings when it opens (it's thin that way: that's its front)
      m.obj.getWorldPosition(p);
      ax.copy(m.axis).transformDirection(m.obj.parent!.matrixWorld);
      const swing = c.clone().sub(p).applyAxisAngle(ax, m.amount).add(p).sub(c);
      m.box.getSize(sz);
      if (sz.x < sz.z) sum.x += Math.sign(swing.x); else sum.z += Math.sign(swing.z);
    }
    if (Math.abs(sum.x) < 0.5 && Math.abs(sum.z) < 0.5) return null;
    return Math.abs(sum.x) > Math.abs(sum.z) ? new THREE.Vector3(Math.sign(sum.x), 0, 0) : new THREE.Vector3(0, 0, Math.sign(sum.z));
  }
  canOpen(id: string) { return this.spotMovers(id).length > 0; }
  isOpen(id: string) { return this.spotMovers(id).some(m => m.to === 1); }
  setOpen(id: string, open: boolean) {
    for (const m of this.spotMovers(id)) this.moveTo(m, open ? 1 : 0);
    if (this.moving.size) this.kick();
  }
  /** Close every door and drawer that's open. */
  closeAll() {
    for (const m of this.movers.values()) if (m.to || m.t) this.moveTo(m, 0);
    if (this.moving.size) this.kick();
  }
  private stepMovers(sec: number) {
    for (const m of this.moving) {
      if (m.wait > 0) { m.wait -= sec; continue; }   // waiting for a door (or a drawer) to get out of the way
      const d = sec / OPEN_SECS;
      m.t = m.to ? Math.min(1, m.t + d) : Math.max(0, m.t - d);
      const e = m.t * m.t * (3 - 2 * m.t);   // smoothstep, like the model's own viewer
      if (m.slide) m.obj.position.copy(m.restP).addScaledVector(m.axis, m.amount * e);
      else m.obj.quaternion.setFromAxisAngle(m.axis, m.amount * e).multiply(m.restQ);
      if (m.t === m.to) this.moving.delete(m);
    }
    // the door's shadow swings with it: redrawn every third frame while it moves, and once when it stops
    // (redrawing the shadows every frame was most of the cost of opening a door on a phone)
    if (++this.moverFrame % 3 === 0 || !this.moving.size) this.shadowDirty = true;
  }

  // ---------- picking ----------
  // the first solid thing under the pointer
  private firstHit(ev: PointerEvent): THREE.Object3D | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    for (const h of this.raycaster.intersectObject(this.house, true)) {
      const o = h.object as THREE.Mesh;
      if (!o.isMesh || o.userData.ghost || !this.isShown(o)) continue;
      const m = o.material as THREE.Material;
      if (m.transparent && m.opacity < 0.5) continue;   // see-through glass and faded tree
      return o;
    }
    return null;
  }
  private spotOf(o: THREE.Object3D | null): Spot | null {
    for (let k: THREE.Object3D | null = o; k && k !== this.house; k = k.parent) {
      const id = this.meshOwner.get(k);
      if (id) return this.spots.get(id) ?? null;
    }
    return null;   // the first solid thing isn't a spot
  }
  // the first solid thing under a tap, as a point on a floor (for "Drop a pin")
  private pickPoint(ev: PointerEvent): PinDef | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    for (const h of this.raycaster.intersectObject(this.house, true)) {
      const o = h.object as THREE.Mesh;
      if (!o.isMesh || o.userData.ghost || o.userData.ink || !this.isShown(o)) continue;
      const m = o.material as THREE.Material;
      if (m.transparent && m.opacity < 0.5) continue;
      const q = h.point, indoor = q.x > FOOT.x0 && q.x < FOOT.x1 && q.z > FOOT.z0 && q.z < FOOT.z1;
      const byY: Level = q.y < 2.6 ? 0 : q.y < 5.6 ? 1 : 2;
      const level = indoor ? (Math.min(byY, this.state.level) as Level) : 0;
      return { id: '', pos: [+q.x.toFixed(3), +(q.y + 0.05).toFixed(3), +q.z.toFixed(3)], level };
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
    if (this.placing) { this.onPlace?.(this.pickPoint(e)); return; }
    const hit = this.firstHit(e), mover = hit && this.moverOf(hit);
    if (mover) { this.toggle(mover); return; }   // a door or a drawer: open it (or close it), one at a time
    const s = this.spotOf(hit);
    this.onSpotClick?.(s ? s.id : null, e.clientX, e.clientY);
  };
  private hoverQueued = false;
  private onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || this.dragging || this.hoverQueued) return;
    if (this.placing) { this.renderer.domElement.style.cursor = 'crosshair'; return; }
    this.hoverQueued = true;
    requestAnimationFrame(() => {
      this.hoverQueued = false;
      const hit = this.firstHit(e);
      this.setHover(this.spotOf(hit), !!hit && !!this.moverOf(hit));
    });
  };
  private setHover(s: Spot | null, door = false) {
    this.renderer.domElement.style.cursor = s || door ? 'pointer' : '';
    if (s === this.hover) return;
    this.hover = s;
    this.glow();
  }

  // ---------- drawing (only when needed) ----------
  invalidate() { this.needsRender = true; this.kick(); }
  private kick() { if (!this.frame && !this.disposed) this.frame = requestAnimationFrame(this.tick); }
  private tick = (now: number) => {
    this.frame = 0;
    let busy = false;
    if (this.flight) {
      const f = this.flight;
      if (f.t0 < 0) f.t0 = now;
      const k = Math.min(1, (now - f.t0) / f.dur), e = f.soft ? (1 - Math.cos(Math.PI * k)) / 2 : ease(k);
      if (f.orb) {   // swing round what you look at (which may itself glide somewhere else)
        const { s0, s1 } = f.orb;
        this.controls.target.lerpVectors(f.t0v, f.t1v, e);
        _sph.set(s0.radius + (s1.radius - s0.radius) * e, s0.phi + (s1.phi - s0.phi) * e, s0.theta + (s1.theta - s0.theta) * e);
        this.camera.position.setFromSpherical(_sph).add(this.controls.target);
      } else {
        this.camera.position.lerpVectors(f.p0, f.p1, e);
        this.controls.target.lerpVectors(f.t0v, f.t1v, e);
      }
      if (k >= 1) this.flight = null;
      this.apply(false);
      busy = true;
    }
    if (this.narrowAfter && !this.flight) { this.narrowAfter = false; this.setWide(false); busy = true; }   // home again
    const sec = this.lastFrame ? Math.min(0.05, (now - this.lastFrame) / 1000) : 1 / 60;
    if (this.held.size) {   // keyboard slide along the ground, relative to where you're facing
      let fx = 0, rx = 0;
      for (const k of this.held) { fx += SLIDE_KEYS[k][1]; rx += SLIDE_KEYS[k][0]; }
      const t = this.controls.target, cam = this.camera.position;
      const fwd = _a.subVectors(t, cam).setY(0).normalize();
      const step = cam.distanceTo(t) * (this.fast ? 1.2 : 0.55) * sec;
      // right = forward turned a quarter clockwise seen from above
      const mx = (fwd.x * fx - fwd.z * rx) * step, mz = (fwd.z * fx + fwd.x * rx) * step;
      t.x += mx; t.z += mz; cam.x += mx; cam.z += mz;
      busy = true;
    }
    if (this.lift) {   // floor change: glide camera and target up / down together
      const L = this.lift, k = Math.min(1, (now - L.t0) / L.dur), want = L.dy * ease(k), d = want - L.done;
      this.controls.target.y += d; this.camera.position.y += d; L.done = want;
      if (k >= 1) this.lift = null;
      busy = true;
    }
    if (this.moving.size) { this.stepMovers(sec); busy = true; }
    if (this.controls.update()) busy = true;
    this.keepOnPatch();
    if (busy && this.lastFrame) {
      const dt = now - this.lastFrame;
      // (not during the opening glide: switching sharpness mid-glide would be the very jolt we're avoiding)
      if (!this.flight?.soft) this.slow = dt > 28 && dt < 200 ? this.slow + 1 : Math.max(0, this.slow - 1);
      if (this.slow > 24 && this.renderer.getPixelRatio() > 1.5) {
        this.renderer.setPixelRatio(1.5); this.resize(); this.slow = 0;
      }
    }
    if (busy && this.lastFrame) { this.frameTimes.push(now - this.lastFrame); if (this.frameTimes.length > 60) this.frameTimes.shift(); }
    this.lastFrame = busy ? now : 0;
    if (busy || this.needsRender) {
      if (this.shadowDirty) { this.renderer.shadowMap.needsUpdate = true; this.shadowDirty = false; }
      this.draw();
      this.needsRender = false;
      this.onFrame?.();
      if (this.onFrame) { clearTimeout(this.behindTimer); this.behindTimer = window.setTimeout(() => this.checkBehind(), 140); }
    }
    if (busy || this.dragging) this.kick();
  };

  // ---------- line styles (outline experiments) ----------
  private draw() {
    if (this.look.mode === 'screen') this.screen!.render(this.renderer, this.scene, this.camera);
    else this.renderer.render(this.scene, this.camera);
  }

  // The wall pieces overlap by a few mm and are told who wins with a depth nudge (fix pass, Dec 2). The
  // slope part of that nudge grows on walls seen side-on and shows up as a line along the floor seam, so
  // the screen lines (and 'tidy' shell lines) keep only the fixed part.
  private flat: boolean | null = null;
  private flatOffsets(flat: boolean, force = false) {
    if (flat === this.flat && !force) return;
    this.flat = flat;
    this.house.traverse(o => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!(o as THREE.Mesh).isMesh || !m || Array.isArray(m) || !m.polygonOffset) return;
      if (m.userData.pof === undefined) m.userData.pof = m.polygonOffsetFactor;
      m.polygonOffsetFactor = flat ? 0 : m.userData.pof;
    });
  }

  getLook() { return { ...this.look }; }
  setLook(look: Look) {
    this.look = { ...look };
    if (look.mode === 'screen' && (look.filter === 'ink' || look.filter === 'blueprint') && look.filter !== this.state.look) {
      this.state.look = look.filter; this.emit();
    }
    const pr = this.renderer.getPixelRatio();
    shellUniforms.color.value.set(look.ink);
    shellUniforms.width.value = look.width * pr;
    shellUniforms.tint.value = look.tint;
    shellUniforms.soft.value = look.soft;
    this.inkMat.visible = look.mode === 'shell';
    if (look.mode === 'shell') this.inkUp();   // built the first time they're needed (does nothing after that)
    this.flatOffsets(look.mode !== 'shell' || look.tidy);
    if (look.mode === 'screen' && !this.screen) {
      this.screen = new ScreenLines();
      const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      this.screen.setSize(s.x, s.y);
    }
    this.screen?.set(look, pr);
    this.invalidate();
  }

  // frames per second while something moves (the last second or so of moving)
  fps() {
    const t = this.frameTimes;
    if (t.length < 10) return 0;
    return 1000 / (t.reduce((a, b) => a + b, 0) / t.length);
  }

  // Frame cost: spin once round the house, drawing each frame and waiting for the graphics chip to
  // finish it, so we measure the real work rather than the screen's 60 fps cap.
  async bench(frames = 90) {
    const gl = this.renderer.getContext(), px = new Uint8Array(4);
    const t = this.controls.target, s = new THREE.Spherical().setFromVector3(_a.copy(this.camera.position).sub(t));
    const keep = this.camera.position.clone();
    const times: number[] = [], info = this.renderer.info;
    let calls = 0, tris = 0;
    this.renderer.shadowMap.needsUpdate = true;
    info.autoReset = false;
    try {
      for (let i = -5; i < frames; i++) {   // 5 warm-up frames
        await new Promise(r => requestAnimationFrame(r));
        if (this.disposed) return null;
        _sph.copy(s); _sph.theta += (Math.max(i, 0) / frames) * Math.PI * 2;
        this.camera.position.setFromSpherical(_sph).add(t);
        this.camera.lookAt(t);
        this.apply(false);
        info.reset();
        const t0 = performance.now();
        this.draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);   // waits for the frame to be done
        if (i >= 0) { times.push(performance.now() - t0); calls = Math.max(calls, info.render.calls); tris = Math.max(tris, info.render.triangles); }
      }
    } finally { info.autoReset = true; }
    this.camera.position.copy(keep); this.camera.lookAt(t); this.apply(false);
    times.sort((a, b) => a - b);
    return {
      avg: times.reduce((a, b) => a + b, 0) / times.length,
      p90: times[Math.floor(times.length * 0.9)],
      calls, tris,
      size: this.renderer.getDrawingBufferSize(new THREE.Vector2()).toArray().join(' × '),
    };
  }

  private keepOnPatch() {   // keep the view on the garden patch (or the estate), so you can't slide off into nowhere
    const lot = this.wide;
    const t = this.controls.target, c = _a.copy(t).clamp(lot ? EMIN : TMIN, lot ? EMAX : TMAX);
    if (!c.equals(t)) { this.camera.position.add(_b.copy(c).sub(t)); t.copy(c); }
  }

  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.renderer.getDrawingBufferSize(shellUniforms.res.value);
    this.screen?.setSize(shellUniforms.res.value.x, shellUniforms.res.value.y);
    this.setLook(this.look);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 30 : 26;   // tall phone screens need a wider view to fit the house
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  private onVisible = () => { if (!document.hidden) { this.shadowDirty = true; this.invalidate(); } };

  dispose() {
    clearTimeout(this.behindTimer);
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVisible);
    this.controls.dispose();
    this.inkMat.dispose();
    this.screen?.dispose();
    this.house.traverse(o => { if (o.userData.ink) (o as THREE.Mesh).geometry.dispose(); });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
