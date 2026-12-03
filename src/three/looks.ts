// Line styles for the house (outline experiments, Dec 3).
// Two ways to draw the ink lines:
//  - 'shell':  every piece gets a back-facing twin pushed out a few pixels and drawn in ink (what's live).
//              Costs ~30 extra draws, nothing else.
//  - 'screen': the house is drawn into an off-screen picture first, then one full-screen pass finds the
//              edges from the depth picture (how far away each pixel is) and draws lines over it.
//              No extra draws, but one extra full-screen pass. It's also where the filters live.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export type LineMode = 'off' | 'shell' | 'screen';
export type Filter = 'ink' | 'pencil' | 'pastel' | 'blueprint';
export type Look = {
  mode: LineMode;
  filter: Filter;
  width: number;   // line width in CSS pixels
  soft: number;    // 0 hard and crisp .. 1 soft and faded
  tint: number;    // 0 one ink colour .. 1 a darker shade of the thing's own colour
  inner: number;   // screen only: 0 outlines only .. 1 also lines where surfaces fold (wall meets floor)
  ink: string;     // ink colour
  tidy: boolean;   // shell only: drop the line along the floor seam (the screen lines never draw it)
};

export const FILTERS: Filter[] = ['ink', 'pencil', 'pastel', 'blueprint'];
// the looks the app's Look button flips between (Mimi, Dec 3: lines drawn over the picture, Ink everyday)
export type AppLook = 'ink' | 'blueprint';
// the outline twins that were live before (kept for the lab)
export const LIVE_LOOK: Look = { mode: 'shell', filter: 'ink', width: 1.3, soft: 0, tint: 0, inner: 0.5, ink: '#3e3b38', tidy: false };
// starting values when you pick a filter (like a game's filter presets); sliders tweak from there
export const PRESETS: Record<Filter, Omit<Look, 'mode' | 'filter' | 'tidy'>> = {
  ink: { width: 1.5, soft: 0.1, tint: 0, inner: 0.5, ink: '#3e3b38' },
  pencil: { width: 1.3, soft: 0.3, tint: 0.1, inner: 0.75, ink: '#3e3b38' },
  pastel: { width: 1.8, soft: 0.65, tint: 0.85, inner: 0.35, ink: '#6d6a8a' },
  blueprint: { width: 1.3, soft: 0.1, tint: 0, inner: 0.85, ink: '#f2f6ff' },
};

export const appLook = (f: AppLook): Look => ({ mode: 'screen', filter: f, tidy: false, ...PRESETS[f] });

// ---------- shell lines ----------
// uniforms shared by every shell material (one per depth-offset group), so one slider moves them all
export const shellUniforms = {
  color: { value: new THREE.Color(0x3e3b38) },
  width: { value: 1.3 },
  res: { value: new THREE.Vector2(1, 1) },
  tint: { value: 0 },
  soft: { value: 0 },
};
export function makeShellMat() {
  return new THREE.ShaderMaterial({
    uniforms: shellUniforms,
    vertexShader: `
      attribute vec3 inkNormal;
      attribute vec3 inkCol;
      uniform float width;
      uniform vec2 res;
      varying vec3 vCol;
      void main() {
        vCol = inkCol;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        mv.xyz *= 1.0004;   // a hair further away, so things standing on the floor don't flicker ink onto it
        vec4 clip = projectionMatrix * mv;
        vec2 d = (projectionMatrix * vec4(normalMatrix * inkNormal, 0.0)).xy;
        float l = length(d);
        if (l > 1e-6) clip.xy += d / l * width / res * 2.0 * clip.w;
        gl_Position = clip;
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float tint, soft;
      varying vec3 vCol;
      void main() {
        vec3 own = vCol * 0.42;                       // a darker shade of the thing's own colour
        vec3 c = mix(color, own, tint);
        c = mix(c, vCol * 0.85, soft * 0.75);          // soft: the line fades towards the surface it sits on
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
  });
}

// average colour of a material (its colour times its picture), in linear light; cached per picture
const avgCache = new WeakMap<object, THREE.Color>();
export function materialColour(m: THREE.Material | undefined, out = new THREE.Color()) {
  const sm = m as THREE.MeshStandardMaterial | undefined;
  out.set(0xbbbbbb);
  if (!sm || !sm.color) return out;
  out.copy(sm.color);
  const img = sm.map?.image as CanvasImageSource & { width?: number; height?: number } | undefined;
  if (img && img.width) {
    let a = avgCache.get(img);
    if (!a) {
      a = new THREE.Color(1, 1, 1);
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 8;
        const cx = cv.getContext('2d', { willReadFrequently: true })!;
        cx.drawImage(img, 0, 0, 8, 8);
        const px = cx.getImageData(0, 0, 8, 8).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
        const n = (px.length / 4) * 255;
        a.setRGB(r / n, g / n, b / n, THREE.SRGBColorSpace);
      } catch { /* picture not readable: keep plain colour */ }
      avgCache.set(img, a);
    }
    out.multiply(a);
  }
  return out;
}

// ---------- screen lines + filters ----------
const FILTER_ID: Record<Filter, number> = { ink: 0, pencil: 1, pastel: 2, blueprint: 3 };

const screenFrag = /* glsl */`
  #include <packing>
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 px;          // one pixel in uv
  uniform mat4 projInv, viewInv;
  uniform float near, far, pxAngle;
  uniform float width, soft, tint, inner;
  uniform vec3 ink;
  uniform int look;
  varying vec2 vUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  // a point's position seen from the camera (metres); background counts as very far
  vec3 viewPos(vec2 uv) {
    uv = (floor(uv / px) + 0.5) * px;   // the middle of the pixel the depth comes from, so flat stays flat
    float d = texture2D(tDepth, uv).x;
    vec4 v = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    return v.xyz / v.w;
  }
  // surface direction at a pixel, from the depth of its neighbours (the closer neighbour on each side,
  // so a pixel right at an edge doesn't mix two surfaces)
  vec3 normalAt(vec2 uv, vec3 P) {
    vec3 l = viewPos(uv - vec2(px.x, 0.0)), r = viewPos(uv + vec2(px.x, 0.0));
    vec3 d = viewPos(uv - vec2(0.0, px.y)), u = viewPos(uv + vec2(0.0, px.y));
    vec3 dx = abs(r.z - P.z) < abs(P.z - l.z) ? r - P : P - l;
    vec3 dy = abs(u.z - P.z) < abs(P.z - d.z) ? u - P : P - d;
    vec3 n = cross(dx, dy);
    float nl = length(n);
    return nl > 1e-12 ? n / nl : vec3(0.0, 0.0, 1.0);   // no NaNs (phones draw those as black specks)
  }
  vec2 snap(vec2 uv) { return (floor(uv / px) + 0.5) * px; }
  // 1 / distance (along the view axis) at a pixel; 0 for open sky
  float invZ(vec2 uv) {
    float d = texture2D(tDepth, snap(uv)).x;
    return d >= 1.0 ? 0.0 : -1.0 / perspectiveDepthToViewZ(d, near, far);
  }
  // How much line a pixel gets from one ring of neighbours r pixels away.
  // 1/distance changes evenly across any flat surface on screen, so for each pair of opposite neighbours
  // the mismatch says how much the surface bends or jumps here, in metres:
  //  - neighbours much nearer: this pixel sits just outside something in front = outline. Drawn outside
  //    the thing, like the live lines, so thin things (railings, bed bars) keep their own colour.
  //  - a little off: a fold (wall meets floor, box corner) = inside line.
  // Returns (outline, fold); best/nb track the nearest neighbour, whose colour tints outlines.
  vec2 ring(vec2 uv, float iP, float r, inout float best, inout vec2 nb) {
    float zP = 1.0 / max(iP, 1e-6);
    float gapSil = 0.04 + zP * 0.006;                  // metres in front before it counts as an outline
    float foot = max(r * pxAngle * zP, 1e-4);          // metres that r pixels cover at that distance
    float t0 = mix(1.8, 0.35, inner);                  // more inside lines = gentler folds count too
    float sil = 0.0, fold = 0.0;
    for (int i = 0; i < 4; i++) {
      float ang = float(i) * 0.78539816;
      vec2 o = vec2(cos(ang), sin(ang)) * r * px;
      float i1 = invZ(uv + o), i2 = invZ(uv - o);
      if (i1 > best) { best = i1; nb = uv + o; }
      if (i2 > best) { best = i2; nb = uv - o; }
      if (iP <= 0.0) { sil = max(sil, step(1e-9, max(i1, i2))); continue; }   // sky right next to something
      float bend = (i1 + i2 - 2.0 * iP) / (iP * iP);
      sil = max(sil, smoothstep(gapSil * 0.6, gapSil * 1.4, bend));
      float g = abs(bend);
      if (g < gapSil) fold = max(fold, smoothstep(t0, t0 * 2.2, g / foot));
    }
    return vec2(sil, fold);
  }

  void main() {
    vec4 base = texture2D(tColor, vUv);
    vec2 uv = vUv;
    vec2 frag = vUv / px;   // pixel position
    if (look == 1) {        // pencil: lines wobble a little, like a hand drew them
      uv += (vec2(vnoise(frag * 0.035), vnoise(frag * 0.035 + 17.0)) - 0.5) * px * 2.6;
    }
    float iP = invZ(uv);
    bool sky = iP <= 0.0;
    float best = iP;
    vec2 nb = uv;
    // two rings (solid core + half-strength rim) keep the lines smooth; soft adds a wider faint ring
    vec2 e2;
    if (soft < 0.2) e2 = (ring(uv, iP, width * 0.75, best, nb) + ring(uv, iP, width * 1.25, best, nb)) * 0.5;
    else e2 = (ring(uv, iP, width * 0.5, best, nb) + ring(uv, iP, width, best, nb) + ring(uv, iP, width * 1.6, best, nb) * soft) / (2.0 + soft);
    float foldW = pow(inner, 0.5) * 0.9;                // inside lines a touch lighter than outlines
    bool outline = e2.x >= e2.y * foldW;
    float e = max(e2.x, e2.y * foldW) * (1.0 - soft * 0.35);

    float a = base.a;
    vec3 col = a > 0.0 ? base.rgb / a : vec3(0.0);   // the picture's edges come pre-multiplied: undo, grade, redo
    vec4 nbc = texture2D(tColor, snap(nb));
    vec3 src = outline && nbc.a > 0.0 ? nbc.rgb / nbc.a : col;   // whose colour a tinted line takes
    vec3 lineCol = mix(ink, src * 0.42, tint);
    float grain = hash(frag) * 0.6 + vnoise(frag * 0.5) * 0.4;   // fine paper texture

    if (look == 1) {               // pencil: greyer colours, paper grain, hatching in the shade
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(l), 0.28);
      col = mix(col, vec3(0.97, 0.96, 0.93), 0.1);
      float hatch = smoothstep(0.55, 0.9, fract((frag.x + frag.y) * 0.16 + vnoise(frag * 0.05) * 0.6));
      col *= 1.0 - hatch * smoothstep(0.32, 0.08, l) * 0.35 * a;
      e *= mix(0.5, 1.0, vnoise(frag * 0.05 + 40.0));    // pressure changes along the stroke
      e *= 0.75 + 0.25 * grain;                          // the paper's tooth breaks the line up a little
      col *= 0.96 + 0.05 * grain;
    } else if (look == 2) {        // pastel: lifted, softer colours
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(l), 0.1);
      col = mix(col, vec3(1.0, 0.96, 0.97), 0.2);
      lineCol = mix(ink, src * 0.38, tint);
      e = min(e * 1.35, 1.0);
    } else if (look == 3) {        // blueprint: flat blue paper, white lines, 1 m grid on floors
      vec3 P = viewPos(uv);
      vec3 N = sky ? vec3(0.0, 0.0, 1.0) : normalAt(uv, P);
      vec3 wp = (viewInv * vec4(P, 1.0)).xyz;
      vec2 fw = fwidth(wp.xz);    // fine here: every pixel takes this branch together
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      vec3 deep = vec3(0.020, 0.075, 0.250), mid = vec3(0.035, 0.135, 0.420);
      vec3 wn = mat3(viewInv) * N;
      float shade = sky ? 0.0 : clamp(0.35 + 0.45 * dot(wn, normalize(vec3(0.3, 1.0, 0.5))), 0.0, 1.0);
      col = mix(deep, mid, shade + l * 0.15);
      if (!sky && wn.y > 0.8) {
        vec2 g = abs(fract(wp.xz + 0.5) - 0.5) / max(fw, vec2(1e-4));
        float gl = 1.0 - min(min(g.x, g.y), 1.0);
        col = mix(col, ink, gl * 0.22);
      }
      col *= 0.95 + 0.08 * grain;
      a = 1.0;
      lineCol = ink;
    }
    // lay the line over the picture (also over the open sky, where the picture is see-through)
    e = clamp(e, 0.0, 1.0);
    float outA = a + e * (1.0 - a);
    vec3 outC = outA > 0.0 ? (col * a * (1.0 - e) + lineCol * e) / outA : vec3(0.0);
    gl_FragColor = vec4(outC, outA);
    #include <colorspace_fragment>
    gl_FragColor.rgb *= outA;   // pre-multiply after the colour encoding, like the canvas does itself
  }`;

export class ScreenLines {
  private rt: THREE.WebGLRenderTarget;
  private quad: FullScreenQuad;
  readonly mat: THREE.ShaderMaterial;

  constructor() {
    // 8-bit sRGB: smooth enough for the eye, half the memory of half-float, and every phone can draw into it.
    // Phones get 2x smoothing instead of 4x to save memory (the canvas already holds its own copy).
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, samples: coarse ? 2 : 4,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: this.rt.texture }, tDepth: { value: this.rt.depthTexture },
        px: { value: new THREE.Vector2(1, 1) }, projInv: { value: new THREE.Matrix4() }, viewInv: { value: new THREE.Matrix4() },
        near: { value: 0.5 }, far: { value: 400 }, pxAngle: { value: 0.001 },
        width: { value: 1.4 }, soft: { value: 0 }, tint: { value: 0 }, inner: { value: 0.5 },
        ink: { value: new THREE.Color(0x3e3b38) }, look: { value: 0 },
      },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: screenFrag,
      depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.mat);
  }

  setSize(w: number, h: number) {
    this.rt.setSize(w, h);
    this.mat.uniforms.px.value.set(1 / w, 1 / h);
  }

  set(look: Look, pixelRatio: number) {
    const u = this.mat.uniforms;
    u.width.value = Math.max(0.5, look.width * pixelRatio);
    u.soft.value = look.soft; u.tint.value = look.tint; u.inner.value = look.inner;
    u.ink.value.set(look.ink);
    u.look.value = FILTER_ID[look.filter];
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const u = this.mat.uniforms;
    u.projInv.value.copy(camera.projectionMatrixInverse);
    u.viewInv.value.copy(camera.matrixWorld);
    u.near.value = camera.near; u.far.value = camera.far;
    u.pxAngle.value = THREE.MathUtils.degToRad(camera.fov) / this.rt.height;
    renderer.setRenderTarget(this.rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }

  dispose() {
    this.rt.depthTexture?.dispose();
    this.rt.dispose();
    this.mat.dispose();
    this.quad.dispose();
  }
}
