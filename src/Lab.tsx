// Style lab for the outline experiments (Dec 3). Only shows when the link ends in ?lab.
// Flip between line styles, tune them with sliders, and measure what each one costs per frame.
import { useEffect, useState } from 'react';
import type { HouseView } from './three/HouseView';
import { LIVE_LOOK, PRESETS, type Filter, type Look } from './three/looks';

// 'light' and 'lightest' are Ink with phone savings (Dec 3): no smoothing of the hidden picture, then also
// fewer depth reads. Same look on purpose, so Measure shows what each saving buys.
type Style = 'off' | 'live' | 'tidy' | Filter | 'light' | 'lightest';
const STYLES: { id: Style; name: string }[] = [
  { id: 'off', name: 'No lines' }, { id: 'live', name: 'Twin lines' }, { id: 'tidy', name: 'Twins, tidied' },
  { id: 'ink', name: 'Ink' }, { id: 'light', name: 'Ink, light' }, { id: 'lightest', name: 'Ink, lightest' },
  { id: 'blueprint', name: 'Blueprint' },
];
const INKS = ['#3e3b38', '#6b4a2f', '#2f4a6b', '#8a4f6e', '#f2f6ff'];
const styleOf = (l: Look): Style => l.mode === 'off' ? 'off' : l.mode === 'shell' ? (l.tidy ? 'tidy' : 'live')
  : l.filter === 'ink' && l.light ? (l.light >= 2 ? 'lightest' : 'light') : l.filter;
function lookFor(s: Style): Look {
  if (s === 'off') return { ...LIVE_LOOK, mode: 'off' };
  if (s === 'live') return { ...LIVE_LOOK };
  if (s === 'tidy') return { ...LIVE_LOOK, tidy: true };
  if (s === 'light' || s === 'lightest') return { mode: 'screen', filter: 'ink', tidy: false, ...PRESETS.ink, light: s === 'light' ? 1 : 2 };
  return { mode: 'screen', filter: s, tidy: false, ...PRESETS[s] };
}
type Result = { name: string; avg: number; p90: number; calls: number };

export default function Lab({ v, ready, appLook }: { v: HouseView | null; ready: boolean; appLook?: string }) {
  const [open, setOpen] = useState(true);
  // starts on whatever the house shows (Ink by default since Dec 3)
  const [look, setLookState] = useState<Look>(() => lookFor('ink'));
  const [fps, setFps] = useState(0);
  const [busy, setBusy] = useState('');
  const [results, setResults] = useState<Result[]>([]);
  const [size, setSize] = useState('');

  const put = (l: Look) => { setLookState(l); v?.setLook(l); };
  const tweak = (k: keyof Look, val: number | string) => put({ ...look, [k]: val });
  const style = styleOf(look);

  // the Look button in the wheel changed it: follow along
  useEffect(() => { if (v) setLookState(v.getLook()); }, [v, appLook]);

  useEffect(() => {
    const t = setInterval(() => setFps(v?.fps() ?? 0), 500);
    return () => clearInterval(t);
  }, [v]);

  // L flips to the next style, like a game's filter button
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'l' && e.key !== 'L') return;
      if ((e.target as HTMLElement).closest('input, select, textarea')) return;
      const i = STYLES.findIndex(s => s.id === style);
      put(lookFor(STYLES[(i + 1) % STYLES.length].id));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const measure = async () => {
    if (!v || busy) return;
    const keep = look, out: Result[] = [];
    for (const s of STYLES) {
      setBusy(`Measuring ${s.name}…`);
      v.setLook(lookFor(s.id));
      const r = await v.bench();
      if (!r) return;
      out.push({ name: s.name, avg: r.avg, p90: r.p90, calls: r.calls });
      setSize(r.size);
      setResults([...out]);
    }
    v.setLook(keep);
    setBusy('');
  };

  if (!open) return <button className="lab-pill" onClick={() => setOpen(true)}>Lab</button>;
  const screen = look.mode === 'screen';
  return (
    <section className="lab" aria-label="Line style lab">
      <header>
        <b>Line lab</b>
        <span className="fps" title="Frames per second while the house moves">{fps ? `${Math.round(fps)} fps` : 'spin to see fps'}</span>
        <button className="x" aria-label="Close the lab" onClick={() => setOpen(false)}>×</button>
      </header>

      <div className="styles" role="group" aria-label="Line style">
        {STYLES.map(s => (
          <button key={s.id} aria-pressed={style === s.id} onClick={() => put(lookFor(s.id))}>{s.name}</button>
        ))}
      </div>

      {look.mode !== 'off' && (
        <>
          <Slider label="Thickness" min={0.5} max={4} step={0.1} value={look.width} show={`${look.width.toFixed(1)} px`} on={x => tweak('width', x)} />
          <Slider label="Softness" min={0} max={1} step={0.05} value={look.soft} show={pct(look.soft)} on={x => tweak('soft', x)} />
          <Slider label="Own colour" hint="0 = one ink colour, 100 = a darker shade of each thing" min={0} max={1} step={0.05} value={look.tint} show={pct(look.tint)} on={x => tweak('tint', x)} />
          {screen && <Slider label="Inside lines" hint="where surfaces fold: wall meets floor, box corners" min={0} max={1} step={0.05} value={look.inner} show={pct(look.inner)} on={x => tweak('inner', x)} />}
          <div className="inks" role="group" aria-label="Ink colour">
            {INKS.map(c => <button key={c} style={{ background: c }} aria-label={`Ink ${c}`} aria-pressed={look.ink === c} onClick={() => tweak('ink', c)} />)}
          </div>
          <button className="reset" onClick={() => put(lookFor(style))}>Reset this style</button>
        </>
      )}

      <div className="bench">
        <button onClick={measure} disabled={!ready || !!busy}>{busy || 'Measure all styles'}</button>
        {results.length > 0 && (
          <table>
            <thead><tr><th>Style</th><th>ms / frame</th><th>slow frames</th><th>draws</th></tr></thead>
            <tbody>{results.map(r => (
              <tr key={r.name}><td>{r.name}</td><td>{r.avg.toFixed(1)}</td><td>{r.p90.toFixed(1)}</td><td>{r.calls}</td></tr>
            ))}</tbody>
          </table>
        )}
        {size && <small>Picture size {size} px. Under 16 ms = smooth 60 fps.</small>}
      </div>
      <small className="sum">{STYLES.find(s => s.id === style)?.name} · {look.width.toFixed(1)} px · soft {pct(look.soft)} · own colour {pct(look.tint)}{screen ? ` · inside ${pct(look.inner)}` : ''} · {look.ink}. Press L to flip styles.</small>
    </section>
  );
}

const pct = (x: number) => `${Math.round(x * 100)}`;
function Slider({ label, hint, min, max, step, value, show, on }:
  { label: string; hint?: string; min: number; max: number; step: number; value: number; show: string; on: (x: number) => void }) {
  return (
    <label className="sl" title={hint}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={e => on(Number(e.target.value))} />
      <small>{show}</small>
    </label>
  );
}
