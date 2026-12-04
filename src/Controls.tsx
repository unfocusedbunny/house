// The view controls, "version 1" (Mimi's pick, Dec 4): an Apple-style bar along the bottom for the walls, turning,
// zoom and the extras (⋯), and a little house in the bottom-left corner to pick the floor, with how many things are
// on each floor beside it in the house's own colours (blue door = ground, ochre shutters = upstairs, red roof = attic,
// hedge green = garden). On a phone the walls are one button that steps through up / cutaway / down, you pinch to
// zoom, and you can swipe the little house up and down.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { LEVELS, SUNS, type HouseView, type Level, type ViewState, type Walls } from './three/HouseView';

// ---------- icons: thin outlines like the phone's own (SF Symbols-ish) ----------
const ICON = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/>',
  cube: '<path d="M12 3 20 7.5v9L12 21 4 16.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  cubeCut: '<path d="M4 10.5 12 15l8-4.5"/><path d="M4 10.5v6L12 21l8-4.5v-6M12 15v6"/><path d="M4 10.5 12 6l8 4.5" stroke-dasharray="2 2.5"/>',
  cubeDown: '<path d="M4 14.5 12 10l8 4.5L12 19z"/><path d="M4 14.5v1.5L12 20.5l8-4.5v-1.5"/>',
  turnL: '<path d="M8 6.5A8 8 0 1 1 4.5 14"/><path d="M3.5 4v5h5"/>',
  turnR: '<path d="M16 6.5A8 8 0 1 0 19.5 14"/><path d="M20.5 4v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  castle: '<path d="M4 21V9h3V6h2v3h2V4l1-1 1 1v5h2V6h2v3h3v12z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>',
  home: '<path d="M4 20V10l8-6 8 6v10z"/><path d="M10 20v-5h4v5"/>',
  help: '<path d="M9.2 9.2a2.9 2.9 0 1 1 4.1 2.6c-.8.4-1.3 1-1.3 1.9v.6"/><circle cx="12" cy="17.6" r=".8" fill="currentColor" stroke="none"/>',
  person: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  dots: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/>',
  pinPlus: '<path d="M12 21s-6-5.3-6-10.5a6 6 0 0 1 9.5-4.9"/><circle cx="12" cy="10.5" r="2"/><path d="M18 4v6M15 7h6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.1" fill="currentColor" stroke="none"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
  pen: '<path d="M4 20l1-4.5L15.5 5a2 2 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  chevUp: '<path d="M6 15l6-6 6 6"/>',
  chevDown: '<path d="M6 9l6 6 6-6"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  offline: '<path d="M3 3l18 18"/><path d="M8.5 8.6A7 7 0 0 0 6 14a4 4 0 0 0 1 7.5h10.5M11 6.2A7 7 0 0 1 18.4 13 3.5 3.5 0 0 1 20 19.6"/>',
};
export type IconName = keyof typeof ICON;
export function Ico({ n, className = '' }: { n: IconName; className?: string }) {
  return <svg className={`ico ${className}`} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICON[n] }} />;
}

// ---------- the sun: the app's own mark (the round menu's middle, loading, the sun slider's knob) ----------
// In the home-screen icon's colours (Mimi, Dec 4): red-orange swirls on sunny yellow, a white ring, a thin ink edge.
// Built once as a path: swirled wedges from the little hub out to the yellow disc.
const SUN = { disc: '#ffc93c', rays: '#ff4a1c', ring: '#ffffff', edge: '#2e2622' };
function sunPath(rays: number, swirl = .32, hub = .24, R = 39) {
  const r0 = R * hub, rm = R * .58, P = (a: number, r: number) => `${(50 + r * Math.cos(a)).toFixed(1)} ${(50 + r * Math.sin(a)).toFixed(1)}`;
  let d = '';
  for (let i = 0; i < rays; i += 2) {
    const a0 = (i / rays) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / rays) * 2 * Math.PI - Math.PI / 2;
    d += `M${P(a0, r0)}Q${P(a0 + swirl, rm)} ${P(a0, R)}A${R} ${R} 0 0 1 ${P(a1, R)}Q${P(a1 + swirl, rm)} ${P(a1, r0)}A${r0} ${r0} 0 0 0 ${P(a0, r0)}Z`;
  }
  return { d, r0 };
}
const SUN_FACE = sunPath(14), SUN_KNOB = sunPath(10, .2, .3);   // seven swirls, like the icon; fewer on the little knob
const sunSvg = (size: number, { d, r0 } = SUN_FACE, bare = false) => {
  const w = Math.max(1.6, 120 / size);   // the hub's outline: about a pixel and a bit at any size
  const frame = bare ? '' : `<circle cx="50" cy="50" r="50" fill="${SUN.edge}"/><circle cx="50" cy="50" r="${50 - Math.max(2.5, 90 / size)}" fill="${SUN.ring}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bare ? '11 11 78 78' : '0 0 100 100'}">${frame}<circle cx="50" cy="50" r="39" fill="${SUN.disc}"/><path d="${d}" fill="${SUN.rays}"/><circle cx="50" cy="50" r="${r0}" fill="${SUN.disc}" stroke="${SUN.rays}" stroke-width="${w}"/></svg>`;
};
// bare: just the yellow disc and swirls, no white ring or ink edge (the round menu's middle, whose white button is the ring; Mimi, Dec 4)
export function Sun({ size, className = '', bare = false }: { size: number; className?: string; bare?: boolean }) {
  const html = useMemo(() => sunSvg(size, SUN_FACE, bare), [size, bare]);
  return <span className={`sun-mark ${className}`} style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}
const SUN_KNOB_URL = `url("data:image/svg+xml,${encodeURIComponent(sunSvg(26, SUN_KNOB))}")`;
const sunTime = (x: number) => {
  const i = Math.min(Math.floor(x), SUNS.length - 2), h = Math.round(SUNS[i].hr + (SUNS[i + 1].hr - SUNS[i].hr) * (x - i));
  return h === 12 ? '12 pm' : h > 12 ? `${h - 12} pm` : `${h} am`;
};

// ---------- the bottom bar ----------
const WALLS: Walls[] = ['up', 'cut', 'down'];
const WALL_WORD = { up: 'Up', cut: 'Cutaway', down: 'Down' } as const;
const WALL_ICON = { up: 'cube', cut: 'cubeCut', down: 'cubeDown' } as const;
export { WALL_ICON };

// a few choices side by side, one picked (the phone's segmented control)
function Seg<T extends string>(p: { label: string; value: T; opts: [T, ReactNode][]; onPick: (v: T) => void; className?: string }) {
  return (
    <div className={`seg ${p.className ?? ''}`} role="group" aria-label={p.label}>
      {p.opts.map(([k, txt]) => (
        <button key={k} type="button" aria-pressed={p.value === k} onClick={() => p.onPick(k)}>{txt}</button>
      ))}
    </div>
  );
}

/** The bar along the bottom. `extra`: rows for the ⋯ sheet that only a phone needs (the estate, help, your login). */
export function ViewBar({ view, v, extra, onUse }: { view: ViewState; v: HouseView | null; extra?: ReactNode; onUse?: () => void }) {
  const [more, setMore] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {   // the ⋯ sheet closes when you tap anywhere else
    if (!more) return;
    const close = (e: PointerEvent) => { if (!(e.target as HTMLElement).closest('.vmore, .vbar .more')) setMore(false); };
    // Escape closes only the sheet (not the card behind it), and puts you back on ⋯
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setMore(false); moreBtn.current?.focus(); } };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc, true); };
  }, [more]);
  const what = view.level === 2 ? 'Roof' : 'Walls';
  const next = WALLS[(WALLS.indexOf(view.walls) + 1) % 3];
  const garden = (g: ViewState['garden']) => { for (let i = 0; i < 2 && v && v.state.garden !== g; i++) v.cycleGarden(); };
  return (
    <>
      <nav className="vbar glass" aria-label="View" onClickCapture={onUse}>
        <Seg className="walls-seg" label={what} value={view.walls} onPick={m => v?.setWalls(m)}
          opts={WALLS.map(m => [m, <><Ico n={WALL_ICON[m]} />{WALL_WORD[m]}</>])} />
        {/* phone: one button steps through up, cutaway, down */}
        <button className="b walls-one" aria-label={`${what}: ${WALL_WORD[view.walls].toLowerCase()}. Tap for ${WALL_WORD[next].toLowerCase()}`}
          onClick={() => v?.setWalls(next)}><Ico n={WALL_ICON[view.walls]} /></button>
        <span className="vr" />
        <button className="b" aria-label="Turn left" title="Turn left (<)" onClick={() => v?.turn(-1)}><Ico n="turnL" /></button>
        <button className="b" aria-label="Turn right" title="Turn right (>)" onClick={() => v?.turn(1)}><Ico n="turnR" /></button>
        <span className="vr zoomer" />
        <button className="b zoomer" aria-label="Zoom out" title="Zoom out (−)" onClick={() => v?.zoom(-1)}><Ico n="minus" /></button>
        <button className="b zoomer" aria-label="Zoom in" title="Zoom in (+)" onClick={() => v?.zoom(1)}><Ico n="plus" /></button>
        <span className="vr" />
        <button ref={moreBtn} className="b more" aria-label="More" title="More" aria-expanded={more} aria-controls="vmore" onClick={() => setMore(m => !m)}><Ico n="more" /></button>
      </nav>
      {more && (
        <div className="vmore glass" id="vmore" onClick={e => { if ((e.target as HTMLElement).closest('.go')) setMore(false); }}>
          <div className="mrow"><span>Drag</span>
            <Seg label="Drag" value={view.move ? 'slide' : 'spin'} opts={[['spin', 'Spins'], ['slide', 'Slides']]} onPick={k => { if ((k === 'slide') !== view.move) v?.toggleMove(); }} />
          </div>
          <div className="mrow"><span>Look</span>
            <Seg label="Look" value={view.look} opts={[['ink', 'Ink'], ['blueprint', 'Blueprint']]} onPick={k => { if (k !== view.look) v?.cycleLook(); }} />
          </div>
          <div className="mrow"><span>Garden</span>
            <Seg label="Garden" value={view.garden} opts={[['all', 'All'], ['ground', 'Ground'], ['off', 'Off']]} onPick={garden} />
          </div>
          <label className="mrow sun" style={{ '--knob': SUN_KNOB_URL } as CSSProperties}>
            <span>Sun</span>
            <input type="range" min={0} max={SUNS.length - 1} step={0.02} value={view.sun} onChange={e => v?.setSun(Number(e.target.value))} aria-valuetext={sunTime(view.sun)} />
            <small>{sunTime(view.sun)}</small>
          </label>
          {extra}
        </div>
      )}
    </>
  );
}

// ---------- the little house: tap a storey to go there (or swipe it up and down) ----------
export type FloorKey = 'ground' | 'up' | 'attic' | 'garden';
export const FLOOR_KEYS: FloorKey[] = ['ground', 'up', 'attic'];
const FLOOR_WORD: Record<FloorKey, string> = { attic: 'Attic', up: 'Upstairs', ground: 'Ground floor', garden: 'Garden' };
const things = (n: number) => (n === 1 ? '1 thing' : `${n} things`);

export function LittleHouse({ level, counts, onLevel }: { level: Level; counts: Record<FloorKey, number>; onLevel: (l: Level) => void }) {
  const sel = FLOOR_KEYS[level];
  const start = useRef<number | null>(null);
  const swiped = useRef(false);
  const go = (l: number) => onLevel(Math.max(0, Math.min(2, l)) as Level);
  // a swipe moves one floor; the tap that ends it doesn't count as a tap too
  const onDown = (e: RPointerEvent) => { start.current = e.clientY; swiped.current = false; };
  const onMove = (e: RPointerEvent) => {
    if (!e.buttons) { start.current = null; return; }   // (pressed, dragged off and let go outside: no swipe on the next hover)
    if (start.current === null || swiped.current) return;
    const dy = e.clientY - start.current;
    if (Math.abs(dy) > 22) { swiped.current = true; go(level + (dy < 0 ? 1 : -1)); }
  };
  const onUp = () => { start.current = null; };
  const tap = (l: Level) => { if (swiped.current) { swiped.current = false; return; } go(l); };
  const step = (d: number) => { if (swiped.current) { swiped.current = false; return; } go(level + d); };
  const on = (k: FloorKey) => (k === sel ? ' on' : '');
  // windows on a storey: light panes, white when it's the one you're on
  const wins = (y: number, xs: number[]) => xs.map(x => <rect key={x} className="win" x={x - 3} y={y} width="6" height="8" rx="1" />);
  return (
    <div className="lhouse glass" data-f={sel} role="group" aria-label={`Floors, on the ${FLOOR_WORD[sel].toLowerCase()}`} title="Floors (Page Up / Page Down)"
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className="lh-main">
      <div className="lh-pic">
        <svg viewBox="-1 7 82 73" aria-hidden="true">
          <g className={`st attic${on('attic')}`}><polygon points="6,29 74,29 60,10 20,10" /><rect className="win" x="36" y="16" width="8" height="8" rx="1.5" /></g>
          <g className={`st up${on('up')}`}><rect x="10" y="31" width="60" height="18" rx="2" />{wins(36, [19, 32, 48, 61])}</g>
          <g className={`st ground${on('ground')}`}><rect x="10" y="51" width="60" height="18" rx="2" />{wins(56, [19, 30, 50, 61])}<rect className="door" x="36" y="57" width="8" height="12" rx="1" /></g>
          <rect className="grass" x="0" y="71" width="80" height="7" rx="3.5" />
        </svg>
        {/* each storey is a button the full width (house and count), the ground one takes in the garden strip */}
        <button className="z attic" aria-pressed={level === 2} aria-label={`Attic, ${things(counts.attic)}`} onClick={() => tap(2)}><b className="n">{counts.attic}</b></button>
        <button className="z up" aria-pressed={level === 1} aria-label={`Upstairs, ${things(counts.up)}`} onClick={() => tap(1)}><b className="n">{counts.up}</b></button>
        <button className="z ground" aria-pressed={level === 0} aria-label={`Ground floor, ${things(counts.ground)}, and the garden, ${things(counts.garden)}`} onClick={() => tap(0)}>
          <b className="n">{counts.ground}</b><b className="n g">{counts.garden}</b>
        </button>
      </div>
      <span className="cap" aria-hidden="true">{LEVELS[level]}</span>
      </div>
      {/* up and down arrows beside it, like the Sims' floor arrows (Mimi, Dec 4: tapping the storeys alone felt unclear) */}
      <div className="lh-arrows">
        <button className="lh-arrow" disabled={level === 2} aria-label="Up a floor" title="Up a floor (Page Up)" onClick={() => step(1)}><Ico n="chevUp" /></button>
        <button className="lh-arrow" disabled={level === 0} aria-label="Down a floor" title="Down a floor (Page Down)" onClick={() => step(-1)}><Ico n="chevDown" /></button>
      </div>
      <span className="sr" aria-live="polite">{LEVELS[level]}</span>
    </div>
  );
}
