'use client';

import { useEffect, useId, useRef, useState } from 'react';

export type Series = { name: string; color: string; values: (number | null)[] };
const TOP = 10;
const FOOT = 20;

/** A round number just above the highest value, so the axis has readable steps. */
function ceiling(v: number): number {
  if (v <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((x) => x * unit).find((x) => x >= v) ?? 10 * unit;
}

/**
 * Lines over time with one axis, a crosshair and the values of the chosen moment (pointer or arrow keys). Gaps stay gaps: a moment
 * without a measurement is no zero. `marks` are lines down the chart, such as a new version.
 */
export function LineChart({ label, times, series, format, height = 170, marks = [], limits = [], max }: {
  label: string;
  /** The words of each moment, oldest first. */
  times: string[];
  series: Series[];
  format: (v: number) => string;
  height?: number;
  marks?: { index: number; text: string }[];
  limits?: { value: number; text: string }[];
  max?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [at, setAt] = useState<number | null>(null);
  const id = useId();
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setWidth(Math.max(160, Math.round(e!.contentRect.width))));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const n = times.length;
  const highest = Math.max(0, ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)));
  const top = max ?? ceiling(Math.max(highest, ...limits.filter((l) => l.value <= highest * 2).map((l) => l.value)));
  const left = 48;
  // The names of the limits stand beside the lines, never on them.
  const right = limits.some((l) => l.value <= top) ? 52 : 6;
  const w = width - left - right;
  const h = height - TOP - FOOT;
  const x = (i: number) => left + (n > 1 ? (i / (n - 1)) * w : w / 2);
  const y = (v: number) => TOP + h - (Math.min(v, top) / top) * h;
  const path = (values: (number | null)[]) => {
    let pen = false;
    return values.map((v, i) => {
      if (v === null) {
        pen = false;
        return '';
      }
      const step = `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
      return step;
    }).join('');
  };
  const alone = (values: (number | null)[], i: number) => values[i] !== null && (values[i - 1] ?? null) === null && (values[i + 1] ?? null) === null;
  const ticks = [...new Set((width > 520 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1]).map((p) => Math.round(p * (n - 1))))];
  const shown = at !== null && at < n ? at : null;

  return (
    <div className="srv-chart" ref={box}>
      {series.length > 1 ? (
        <div className="srv-legend">
          {series.map((s) => (
            <span key={s.name}>
              <i style={{ background: s.color }} aria-hidden /> {s.name}
            </span>
          ))}
        </div>
      ) : null}
      <svg
        width={width}
        height={height}
        role="img"
        tabIndex={0}
        aria-label={`${label}. ${series.map((s) => { const v = s.values.filter((q): q is number => q !== null); return v.length ? `${s.name}: last ${format(v[v.length - 1]!)}, highest ${format(Math.max(...v))}` : `${s.name}: not measured`; }).join('. ')}`}
        aria-describedby={shown === null ? undefined : id}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - left) / w) * (n - 1)))));
        }}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (!d || !n) return;
          e.preventDefault();
          setAt((v) => Math.max(0, Math.min(n - 1, (v ?? n) + d)));
        }}
      >
        {[0, 0.5, 1].map((p) => (
          <g key={p}>
            <line x1={left} x2={width - right} y1={y(top * p)} y2={y(top * p)} className="srv-grid" />
            <text x={left - 6} y={y(top * p) + 4} textAnchor="end">
              {format(top * p)}
            </text>
          </g>
        ))}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={height - 4} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
            {times[i]}
          </text>
        ))}
        {limits.filter((l) => l.value <= top).map((l) => (
          <g key={l.text}>
            <line x1={left} x2={width - right} y1={y(l.value)} y2={y(l.value)} className="srv-limit" />
            <text x={width - right + 6} y={y(l.value) + 4}>
              {l.text}
            </text>
          </g>
        ))}
        {marks.map((m) => (
          <line key={m.text} x1={x(m.index)} x2={x(m.index)} y1={TOP} y2={TOP + h} className="srv-mark">
            <title>{m.text}</title>
          </line>
        ))}
        {series.map((s) => (
          <g key={s.name}>
            <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {s.values.map((v, i) => (alone(s.values, i) ? <circle key={i} cx={x(i)} cy={y(v!)} r={2.5} fill={s.color} /> : null))}
          </g>
        ))}
        {shown !== null ? (
          <g>
            <line x1={x(shown)} x2={x(shown)} y1={TOP} y2={TOP + h} className="srv-cross" />
            {series.map((s) => (s.values[shown] === null || s.values[shown] === undefined ? null : <circle key={s.name} cx={x(shown)} cy={y(s.values[shown]!)} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />))}
          </g>
        ) : null}
      </svg>
      {shown !== null ? (
        <div className="srv-tip" id={id} role="status" style={x(shown) > width / 2 ? { right: width - x(shown) + 10 } : { left: x(shown) + 10 }}>
          <strong>{times[shown]}</strong>
          {series.map((s) => (
            <span key={s.name}>
              <i style={{ background: s.color }} aria-hidden /> {s.name} <b>{s.values[shown] === null || s.values[shown] === undefined ? 'not measured' : format(s.values[shown]!)}</b>
            </span>
          ))}
          {marks.filter((m) => m.index === shown).map((m) => (
            <span key={m.text}>{m.text}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
