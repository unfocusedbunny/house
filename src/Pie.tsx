// A round menu that pops out where you tapped, like the one in the Sims (Mimi's references, Dec 3), in our own
// white-and-ink look: pills in a ring, each with a little ink knob on its inner end (the same dot as the markers),
// "…" on the ones that open more, and the shutter sun in the middle. Tapping the middle goes back one step;
// tapping anywhere else closes it, which is also how "stay here" works.
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export type PieItem = { label: string; sub?: PieItem[]; run?: () => void; danger?: boolean; hint?: string };
type Step = { title: string; items: PieItem[] };

const MAX = 8;
// more than fit in one ring: the last place becomes "More…"
const fit = (items: PieItem[]): PieItem[] => (items.length <= MAX ? items : [...items.slice(0, MAX - 1), { label: 'More', sub: items.slice(MAX - 1) }]);
const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

export function Pie(p: { x: number; y: number; title: string; items: PieItem[]; hub: ReactNode; onClose: () => void }) {
  // Where you are in the menu, as the choices you picked (name and place in the ring). The steps are rebuilt from
  // the latest items on every render, so a menu that stays open while the other phone changes things never acts
  // on old information.
  const [path, setPath] = useState<{ label: string; i: number }[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const stack: Step[] = [{ title: p.title, items: p.items }];
  for (const { label, i } of path) {
    const here = fit(stack[stack.length - 1].items);
    const same = (it?: PieItem) => !!it && it.label === label && !!it.sub;
    const next = same(here[i]) ? here[i] : here.find(same);   // same place first, so two with one name stay apart
    if (!next) break;   // that branch is gone now: stay one step up
    stack.push({ title: label, items: next.sub! });
  }
  const depth = stack.length - 1;
  useEffect(() => { if (path.length > depth) setPath(path.slice(0, depth)); }, [path, depth]);   // forget a branch that went away
  const step = stack[depth];
  const list = fit(step.items);

  const back = () => (depth > 0 ? setPath(path.slice(0, depth - 1)) : p.onClose());
  const pick = (it: PieItem) => {
    if (it.sub) setPath([...path.slice(0, depth), { label: it.label, i: list.indexOf(it) }]);
    else { p.onClose(); it.run?.(); }
  };
  // keyboard: the first choice gets focus, arrows go round, Esc goes back
  // closing hands focus back to the dot or row that opened it (unless a choice put it somewhere new, like an editor)
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    return () => { if (from?.isConnected && (document.activeElement === document.body || !document.activeElement)) from.focus(); };
  }, []);   // (before the next one, which moves focus into the menu)
  useEffect(() => { box.current?.querySelector<HTMLButtonElement>('.pie-btn')?.focus(); }, [stack.length]);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); return; }
    if (e.key === 'Tab') {   // Tab goes round the menu (choices and the sun), never into the page behind it
      const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('.pie-btn, .pie-hub') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      e.preventDefault();
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      return;
    }
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const btns = [...(box.current?.querySelectorAll<HTMLButtonElement>('.pie-btn') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    btns[(i + d + btns.length) % btns.length]?.focus();
  };

  // the ring: an upright oval, narrow enough that the side pills have room on a phone
  const W = window.innerWidth, H = window.innerHeight, small = W < 560;
  const rx = small ? 44 : 58, ry = small ? 96 : 104;
  const cx = small ? W / 2 : clamp(p.x, 250, W - 250);   // a phone is only just wide enough: the ring sits in the middle
  // the name above the ring stays clear of the search bar (phone: it sits under the title)
  const lo = ry + 84 + (small ? 124 : 72), hi = H - ry - 70;
  const cy = lo > hi ? hi : clamp(p.y, lo, hi);   // a short screen: the choices stay on it, the name can tuck under the top
  const n = list.length;

  return (
    <div className="pie" ref={box} onKeyDown={onKey} role="dialog" aria-modal="true" aria-label={p.title}>
      <div className="pie-scrim" onClick={p.onClose} aria-hidden="true" />
      <div className="pie-ring" role="menu" aria-label={step.title} key={stack.length}>
        <button className="pie-hub" style={{ left: cx, top: cy }} onClick={back} aria-label={stack.length > 1 ? 'Back' : 'Close'} title={stack.length > 1 ? 'Back' : 'Close'}>
          {p.hub}
        </button>
        {/* the name sits above the ring (the top pill is always the highest one), clear of the side pills */}
        <button className="pie-title" style={{ left: cx, top: cy - ry - 84 }} onClick={back} tabIndex={-1}>
          {stack.length > 1 && <span aria-hidden="true">‹ </span>}{step.title}
        </button>
        {list.map((it, i) => {
          const a = -Math.PI / 2 + (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
          const ax = cx + rx * c, ay = cy + ry * s;
          const side = c > 0.2 ? 'r' : c < -0.2 ? 'l' : s < 0 ? 't' : 'b';
          const room = side === 'r' ? W - ax - 14 : side === 'l' ? ax - 14 : W - 28;
          const style = { left: ax, top: ay, '--fx': `${cx - ax}px`, '--fy': `${cy - ay}px`, animationDelay: `${i * 18}ms` } as CSSProperties;
          return (
            <div key={it.label + i} className={`pie-at ${side}`} style={style}>
              <i className="knob" aria-hidden="true" />
              <button role="menuitem" className={`pie-btn${it.danger ? ' danger' : ''}`} style={{ maxWidth: room }} onClick={() => pick(it)}
                aria-haspopup={it.sub ? 'menu' : undefined} title={it.hint}>
                {it.label}{it.sub ? '…' : ''}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
