'use client';

/**
 * BookOne's AI mark, "Orbit": three abacus beads on a ring (docs/AI_AGENTS_DESIGN.md section 3.6). It moves differently for
 * each state of a run, and at a few special moments it becomes the mascot: a centre bead with a face, the beads circling it.
 *
 * Own code, no animation library: one requestAnimationFrame loop drives every mark on screen and stops when none is moving.
 * Idle runs at full speed; every other state and moment runs at 0.75x (owner's choice). With "reduce motion" turned on in
 * the system, the mark draws one still frame per state. The mark is decorative (aria-hidden): text next to it says the state.
 */
import { useEffect, useRef } from 'react';

export type AiMarkState = 'idle' | 'thinking' | 'tool' | 'writing' | 'waiting' | 'done' | 'error';
/** Mascot moments. matched and closed are for the reconciliation agent and month close (Release B and later). */
export type AiMarkMoment = 'welcome' | 'matched' | 'closed' | 'limit' | 'oops';

/**
 * Which state a run shows. While it runs: a report being read (a tool chip still without its result) is "tool", answer text
 * arriving is "writing", anything else "thinking". After it: the done or error flash, then idle.
 */
export function runMarkState(busy: boolean, last: { type: 'text' } | { type: 'tool'; chip: { preview?: string } } | undefined, flash: 'done' | 'error' | null): AiMarkState {
  if (!busy) return flash ?? 'idle';
  if (last?.type === 'tool' && !last.chip.preview) return 'tool';
  if (last?.type === 'text') return 'writing';
  return 'thinking';
}

/** A finished run's status from the server: a failure (provider or server error) is not a stop, nor the month's limit. */
export function runFailed(status: string): boolean {
  return status !== 'done' && status !== 'stopped' && status !== 'over_budget';
}

const IDLE_SPEED = 1;
const ACTIVE_SPEED = 0.75;

const V1 = '#7F77DD';
const V2 = '#534AB7';
const RING = '#AFA9EC';
const RED = '#E24B4A';
const GOLD = '#E3A81B';
const GREEN = '#1D9E75';
const D = Math.PI / 180;
const RR = 28;
const SVG_NS = 'http://www.w3.org/2000/svg';

const MOOD: Record<AiMarkMoment, Mood> = { welcome: 'happy', matched: 'happy', closed: 'happy', limit: 'sleepy', oops: 'worried' };
type Mood = 'normal' | 'happy' | 'sleepy' | 'worried';

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const backOut = (x: number) => {
  const c = 1.7;
  const y = x - 1;
  return 1 + (c + 1) * y * y * y + c * y * y;
};

function mix(h1: string, h2: string, f: number): string {
  if (f <= 0) return h1;
  const a = parseInt(h1.slice(1), 16);
  const b = parseInt(h2.slice(1), 16);
  const r = Math.round(lerp(a >> 16, b >> 16, f));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, f));
  const c = Math.round(lerp(a & 255, b & 255, f));
  return `#${((1 << 24) + (r << 16) + (g << 8) + c).toString(16).slice(1)}`;
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent.appendChild(e);
  return e;
}

function set(e: Element, attrs: Record<string, string | number>): void {
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
}

function makeBead(parent: Element, fill: string) {
  const body = el('ellipse', { fill }, parent);
  const shine = el('circle', { fill: '#fff', opacity: 0.5 }, parent);
  return (x: number, y: number, r: number, sx = 1, sy = 1, col = fill, spin = 0, rot = 0) => {
    set(body, { cx: x, cy: y, rx: Math.max(0, r * sx), ry: Math.max(0, r * sy), fill: col, transform: rot ? `rotate(${rot} ${x} ${y})` : '' });
    const a = -2.2 + spin;
    set(shine, { cx: x + Math.cos(a) * r * 0.45, cy: y + Math.sin(a) * r * 0.45, r: Math.max(0, r * 0.22) });
  };
}

function makeFace(parent: Element) {
  const g = el('g', { opacity: 0 }, parent);
  const l = el('ellipse', { fill: '#fff' }, g);
  const r = el('ellipse', { fill: '#fff' }, g);
  const mouth = el('path', { fill: 'none', stroke: '#fff', 'stroke-width': 1.6, 'stroke-linecap': 'round', d: 'M0 0' }, g);
  return (on: boolean, x: number, y: number, sc: number, mood: Mood, t: number) => {
    g.setAttribute('opacity', on ? '1' : '0');
    if (!on) return;
    let rx = 2 * sc;
    let ry = 3 * sc;
    if (mood === 'sleepy') ry = 0.6 * sc;
    if (mood === 'worried') {
      rx = 2.4 * sc;
      ry = 3.4 * sc;
    }
    if (t % 3.6 < 0.12 && mood !== 'sleepy') ry *= 0.15;
    set(l, { cx: x - 4.2 * sc, cy: y - 2 * sc, rx, ry });
    set(r, { cx: x + 4.2 * sc, cy: y - 2 * sc, rx, ry });
    let d = 'M0 0';
    if (mood === 'happy') d = `M${x - 4 * sc} ${y + 3.5 * sc} Q${x} ${y + 7.5 * sc} ${x + 4 * sc} ${y + 3.5 * sc}`;
    if (mood === 'worried') d = `M${x - 3.5 * sc} ${y + 6.5 * sc} Q${x} ${y + 3.8 * sc} ${x + 3.5 * sc} ${y + 6.5 * sc}`;
    mouth.setAttribute('d', d);
  };
}

type Particle = { x: number; y: number; vx: number; vy: number; life: number; g: number; z: boolean; e: SVGElement };

function makeParticles(parent: Element) {
  const g = el('g', {}, parent);
  const list: Particle[] = [];
  return {
    burst(x: number, y: number, n: number, speed = 60) {
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
        const s = speed * (0.6 + Math.random() * 0.6);
        const e = el('circle', { r: 1.8 + Math.random() * 1.5, fill: [V1, GOLD, GREEN, V2][i % 4] }, g);
        list.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 20, life: 1, g: 120, z: false, e });
      }
    },
    z(x: number, y: number) {
      const e = el('text', { 'font-size': 12, class: 'ai-mark-z' }, g);
      e.textContent = 'z';
      list.push({ x, y, vx: 6, vy: -14, life: 1.6, g: 0, z: true, e });
    },
    step(dt: number) {
      for (let i = list.length - 1; i >= 0; i--) {
        const q = list[i];
        q.life -= dt;
        q.vy += q.g * dt;
        q.x += q.vx * dt;
        q.y += q.vy * dt;
        if (q.life <= 0) {
          q.e.remove();
          list.splice(i, 1);
        } else if (q.z) set(q.e, { x: q.x, y: q.y, opacity: clamp(q.life) });
        else set(q.e, { cx: q.x, cy: q.y, opacity: clamp(q.life * 1.4) });
      }
    },
    clear() {
      for (const q of list) q.e.remove();
      list.length = 0;
    },
  };
}

type Flags = { burst?: boolean; z?: number };

/**
 * Builds the Orbit drawing inside an <svg viewBox="0 0 96 96"> and returns its frame function. Small marks (the header
 * button, 20 px) get a ring at least 1.3 screen pixels wide and larger beads, or the ring disappears and the beads read as
 * an arrow.
 */
function buildOrbit(svg: SVGSVGElement, still: boolean, size: number) {
  const ringWidth = Math.max(2.5, (1.3 * 96) / size);
  const beadScale = size <= 28 ? 1.3 : 1;
  const ring = el('circle', { cx: 48, cy: 48, r: RR, fill: 'none', stroke: RING, 'stroke-width': ringWidth }, svg);
  const ghosts: SVGCircleElement[] = [];
  for (let i = 0; i < 15; i++) ghosts.push(el('circle', { fill: i >= 5 && i < 10 ? V2 : V1, opacity: 0 }, svg));
  const star = el('path', { d: 'M0 -9 L2.4 -2.4 L9 0 L2.4 2.4 L0 9 L-2.4 2.4 L-9 0 L-2.4 -2.4 Z', fill: GOLD, opacity: 0 }, svg);
  const big = makeBead(svg, V2);
  const beads = [makeBead(svg, V1), makeBead(svg, V2), makeBead(svg, V1)];
  const check = el(
    'path',
    { d: 'M41 48 L46 53 L56 42', fill: 'none', stroke: '#fff', 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': 24, 'stroke-dashoffset': 24, opacity: 0 },
    svg,
  );
  const face = makeFace(svg);
  const parts = makeParticles(svg);
  let fl: Flags = {};
  const burst = (x: number, y: number, n: number, speed?: number) => {
    if (!still) parts.burst(x, y, n, speed);
  };

  return {
    reset() {
      fl = {};
      parts.clear();
    },
    frame(t: number, ts: number, dt: number, st: AiMarkState, moment: AiMarkMoment | null) {
      const mode: AiMarkState | AiMarkMoment = moment ?? st;
      let a = [150 * D, 90 * D, 30 * D];
      let rad = [RR, RR, RR];
      let R = [8, 10, 8];
      let sx = [1, 1, 1];
      let sy = [1, 1, 1];
      let rot = [0, 0, 0];
      let trail = false;
      let starO = 0;
      let starS = 1;
      let bigR = 0;
      let checkOff = 24;
      let dash = '';
      let dashOff = 0;
      let red = 0;
      let shx = 0;
      let ringO = 1;

      switch (mode) {
        case 'idle': {
          const b = 1 + 0.04 * Math.sin(t * 2.2);
          R = R.map((r) => r * b);
          a = a.map((x, i) => x + 0.04 * Math.sin(t * 1.5 + i));
          break;
        }
        case 'thinking': {
          const sp = ts * 3.4;
          a = [0, 1, 2].map((i) => Math.PI / 2 + sp - i * (0.75 + 0.45 * Math.sin(ts * 2.1)));
          trail = true;
          break;
        }
        case 'tool':
          a = [0, 1, 2].map((i) => ts * 1.4 + i * 2.0944);
          R = R.map((r, i) => r * (1 + 0.2 * Math.max(0, Math.sin(ts * 6 - i * 2.0944))));
          starO = 1;
          starS = 1 + 0.25 * Math.sin(ts * 6);
          break;
        case 'writing': {
          const lead = ts * 5.2 + 0.8 * Math.sin(ts * 2.6);
          const gap = 0.45 + 0.25 * Math.sin(ts * 2.6 + 1);
          const speed = 1 + 0.35 * Math.cos(ts * 2.6);
          a = [0, 1, 2].map((i) => lead - i * gap);
          sx = sx.map(() => 1 + 0.2 * speed);
          sy = sy.map(() => 0.85);
          rot = a.map((x) => x / D + 90);
          break;
        }
        case 'waiting':
          dash = '4 6';
          dashOff = -ts * 10;
          R = R.map((r, i) => r * (1 + 0.06 * Math.sin(t * 2.4 - i)));
          break;
        case 'done': {
          const f = easeOut(clamp(ts / 0.4));
          rad = rad.map((r) => r * (1 - f));
          R = R.map((r) => r * (1 - f));
          bigR = 16 * backOut(clamp((ts - 0.3) / 0.4));
          checkOff = 24 * (1 - easeOut(clamp((ts - 0.6) / 0.35)));
          if (ts > 0.6 && !fl.burst) {
            fl.burst = true;
            burst(48, 48, 16, 70);
          }
          ringO = 1 - f * 0.6;
          break;
        }
        case 'error': {
          const tg = [112, 90, 68];
          a = a.map((x, i) => (tg[i] + (x / D - tg[i]) * Math.exp(-4 * ts) * Math.cos(12 * ts)) * D);
          red = clamp(1.4 - ts);
          shx = 4 * Math.exp(-5 * ts) * Math.sin(ts * 45);
          break;
        }
        case 'welcome':
          a = [0, 1, 2].map((i) => ts * 4 + i * 2.0944);
          break;
        case 'matched':
          a = [0, 1, 2].map((i) => ts * 7 + i * 2.0944);
          if (ts > 0.2 && !fl.burst) {
            fl.burst = true;
            burst(48, 48, 18, 75);
          }
          break;
        case 'closed': {
          const f = easeOut(clamp(ts / 0.8));
          const tg = [-130, -90, -50];
          a = a.map((x, i) => lerp(x + Math.PI * 2, tg[i] * D, f));
          if (ts > 0.8 && !fl.burst) {
            fl.burst = true;
            burst(48, 20, 14);
          }
          break;
        }
        case 'limit':
          a = [120, 90, 60].map((x, i) => x * D + 0.06 * Math.sin(t * 1.2 + i));
          rad = rad.map((r) => r + 2);
          shx = 1.5 * Math.sin(t * 1.3);
          if (!still && (fl.z === undefined || t - fl.z > 1)) {
            fl.z = t;
            parts.z(62, 30);
          }
          break;
        case 'oops':
          a = a.map((x, i) => x + 0.15 * Math.sin(ts * 30 + i) * Math.exp(-2 * ts));
          red = clamp(1.2 - ts) * 0.8;
          shx = 4 * Math.exp(-4 * ts) * Math.sin(ts * 45);
          break;
      }

      R = R.map((r) => r * beadScale);
      let bigY = 48;
      if (moment) {
        bigR = 14;
        R = R.map((r) => r * 0.6);
        if (moment === 'welcome' && ts < 2) bigY -= 6 * Math.max(0, Math.sin(ts * 7));
        if (moment === 'matched' && ts < 1.6) bigY -= 8 * Math.max(0, Math.sin(ts * 9));
      }

      set(ring, { cx: 48 + shx, opacity: ringO, 'stroke-dasharray': dash || 'none', 'stroke-dashoffset': dashOff });
      ghosts.forEach((g, j) => {
        const i = Math.floor(j / 5);
        const k = (j % 5) + 1;
        if (!trail) {
          g.setAttribute('opacity', '0');
          return;
        }
        const an = a[i] - k * 0.13;
        set(g, { cx: 48 + Math.cos(an) * RR, cy: 48 + Math.sin(an) * RR, r: R[i] * (1 - k * 0.14), opacity: 0.35 * (1 - k / 6) });
      });
      set(star, { opacity: starO, transform: `translate(${48 + shx} 48) rotate(${ts * 120}) scale(${starS})` });
      big(48 + shx, bigY, bigR, 1, 1, mix(V2, RED, red), Math.sin(t) * 0.4);
      beads.forEach((draw, i) => draw(48 + shx + Math.cos(a[i]) * rad[i], 48 + Math.sin(a[i]) * rad[i], R[i], sx[i], sy[i], mix(i === 1 ? V2 : V1, RED, red), 0, rot[i]));
      set(check, { 'stroke-dashoffset': checkOff, opacity: mode === 'done' ? 1 : 0 });
      face(Boolean(moment), 48 + shx, bigY, 1.15, moment ? MOOD[moment] : 'normal', t);
      parts.step(dt);
    },
  };
}

// ------------------------------------------------------------------ one loop for every mark on screen

type Runner = { step: (dt: number) => void };
const running = new Set<Runner>();
let rafId = 0;
let lastTick = 0;

function tick(now: number) {
  const dt = Math.min(0.05, (now - lastTick) / 1000);
  lastTick = now;
  running.forEach((r) => r.step(dt));
  rafId = running.size ? requestAnimationFrame(tick) : 0;
}

function startRunner(r: Runner) {
  running.add(r);
  if (!rafId) {
    lastTick = performance.now();
    rafId = requestAnimationFrame(tick);
  }
}

function prefersStill(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export function AiMark({ state = 'idle', moment = null, size = 24, className }: { state?: AiMarkState; moment?: AiMarkMoment | null; size?: number; className?: string }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const ctl = useRef<{ set: (s: AiMarkState, m: AiMarkMoment | null) => void } | null>(null);
  // The state to show, read when the drawing is rebuilt (a new size) so it does not fall back to idle.
  const want = useRef({ state, moment });
  want.current = { state, moment };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const still = prefersStill();
    const orbit = buildOrbit(svg, still, size);
    const live = { state: 'idle' as AiMarkState, moment: null as AiMarkMoment | null, clock: 0, t0: 0 };
    const drawStill = () => orbit.frame(0, live.state === 'done' || live.moment ? 3 : 0, 0, live.state, live.moment);
    const runner: Runner = {
      step(dt) {
        const speed = live.state === 'idle' && !live.moment ? IDLE_SPEED : ACTIVE_SPEED;
        const d = dt * speed;
        live.clock += d;
        orbit.frame(live.clock, live.clock - live.t0, d, live.state, live.moment);
      },
    };
    ctl.current = {
      set(s, m) {
        live.state = s;
        live.moment = m;
        live.t0 = live.clock;
        orbit.reset();
        if (still) drawStill();
      },
    };
    ctl.current.set(want.current.state, want.current.moment);
    // Draw the first frame now, so the mark is never blank while it waits for the next animation frame.
    if (!still) {
      orbit.frame(live.clock, 0, 0, live.state, live.moment);
      startRunner(runner);
    }
    return () => {
      running.delete(runner);
      ctl.current = null;
      while (svg.firstChild) svg.removeChild(svg.firstChild);
    };
  }, [size]);

  useEffect(() => {
    ctl.current?.set(state, moment);
  }, [state, moment]);

  return <svg ref={svgRef} className={`ai-mark${className ? ` ${className}` : ''}`} viewBox="0 0 96 96" width={size} height={size} aria-hidden focusable="false" />;
}
