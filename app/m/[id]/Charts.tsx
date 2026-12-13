'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CompositePhase, CompositeWeight } from '@/lib/cot';
import { fmtPrice, fmtPriceAxis, fmtSigned } from '@/lib/format';

export type ChartPoint = {
  d: string;
  price: number | null;
  osc: number | null;
  oscDelta4: number | null;
  oscPhase: CompositePhase | null;
  algo: number | null;
  insider: number | null;
  ctaPct: number | null;
  volAlloc: number | null;
  insiderBuyPct: number | null;
  dixPct: number | null;
} & Record<string, number | string | null>;

type RangeKey = '3M' | '6M' | '1Y' | '3Y' | '5Y' | '10Y' | 'All' | 'Custom';

const OSC_PHASE_META: Record<CompositePhase, { label: string; color: string }> = {
  Accumulation: { label: 'Accumulation', color: '#10b981' },
  'Sell-off': { label: 'Sell-off', color: '#06b6d4' },
  Markup: { label: 'Markup / Buying', color: '#22c55e' },
  Equilibrium: { label: 'Equilibrium', color: '#94a3b8' },
  Unwind: { label: 'Unwind', color: '#fb923c' },
  Distribution: { label: 'Distribution', color: '#ef4444' },
};

const RANGES: { label: RangeKey; weeks: number }[] = [
  { label: '3M', weeks: 13 },
  { label: '6M', weeks: 26 },
  { label: '1Y', weeks: 52 },
  { label: '3Y', weeks: 156 },
  { label: '5Y', weeks: 260 },
  { label: '10Y', weeks: 520 },
  { label: 'All', weeks: Infinity },
];

const MIN_ZOOM_WEEKS = 8;

const axis = { stroke: 'rgb(var(--muted))', fontSize: 11, tickLine: false, axisLine: false };
const grid = <CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} />;

const tickDate = (d: string) => {
  if (!d || !d.includes('-')) return '';
  const [y, m] = d.split('-');
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1]} ${y.slice(2)}`;
};

function TogglePill({
  active,
  onClick,
  color,
  label,
  title,
}: {
  active: boolean;
  onClick: () => void;
  color: string;
  label: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
        active ? 'border-line text-fg' : 'border-transparent text-muted opacity-45 hover:opacity-75'
      }`}
    >
      <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
    </button>
  );
}

export default function Charts({
  points,
  compositeMeta,
}: {
  points: ChartPoint[];
  compositeMeta: CompositeWeight[];
}) {
  const minDate = points[0]?.d ?? '';
  const maxDate = points[points.length - 1]?.d ?? '';
  const defaultFrom = points[Math.max(0, points.length - 156)]?.d ?? minDate;

  const [range, setRange] = useState<RangeKey>('3Y');
  const [customFrom, setCustomFrom] = useState(defaultFrom);
  const [customTo, setCustomTo] = useState(maxDate);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [showCot, setShowCot] = useState(true);
  const [showAlgo, setShowAlgo] = useState(true);
  const [showInsider, setShowInsider] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [priceScale, setPriceScale] = useState(1);

  const boxRef = useRef<HTMLDivElement>(null);
  const pinchDist = useRef<number | null>(null);
  const dragX = useRef<number | null>(null);
  const axisDragY = useRef<number | null>(null);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const hasPrice = useMemo(() => points.some((p) => p.price !== null), [points]);
  const hasAlgo = useMemo(() => points.some((p) => p.algo !== null), [points]);
  const hasInsider = useMemo(() => points.some((p) => p.insider !== null), [points]);
  const hasTriad = hasAlgo || hasInsider;

  const priceOn = hasPrice && showPrice;
  const algoOn = hasAlgo && showAlgo;
  const insiderOn = hasInsider && showInsider;

  const baseData = useMemo(() => {
    let slice: ChartPoint[];
    if (range === 'Custom') {
      const from = customFrom || minDate;
      const to = customTo || maxDate;
      slice = points.filter((p) => p.d >= from && p.d <= to);
    } else {
      const w = RANGES.find((r) => r.label === range)!.weeks;
      if (!Number.isFinite(w) || !maxDate) {
        slice = points;
      } else {
        const cutoff = new Date(Date.parse(`${maxDate}T00:00:00Z`) - w * 7 * 86_400_000).toISOString().slice(0, 10);
        slice = points.filter((p) => p.d >= cutoff);
      }
    }
    // Insert a null break marker across multi-month data hiatuses (e.g. RTY 2008–2017 ICE gap)
    // so lines break cleanly instead of drawing a straight line across missing years.
    const out: ChartPoint[] = [];
    for (let i = 0; i < slice.length; i++) {
      if (
        i > 0 &&
        Date.parse(`${slice[i].d}T00:00:00Z`) - Date.parse(`${slice[i - 1].d}T00:00:00Z`) > 60 * 86_400_000
      ) {
        out.push({
          d: '',
          price: null,
          osc: null,
          oscDelta4: null,
          oscPhase: null,
          algo: null,
          insider: null,
          ctaPct: null,
          volAlloc: null,
          insiderBuyPct: null,
          dixPct: null,
        });
      }
      out.push(slice[i]);
    }
    return out;
  }, [points, range, customFrom, customTo, minDate, maxDate]);

  const data = useMemo(() => {
    if (!zoom) return baseData;
    const start = Math.max(0, Math.min(zoom[0], baseData.length - 1));
    const end = Math.max(start, Math.min(zoom[1], baseData.length - 1));
    return baseData.slice(start, end + 1);
  }, [baseData, zoom]);

  const hasHiatus = useMemo(() => data.some((p) => p.d === ''), [data]);

  const handleZoom = useCallback(
    (factor: number, ratio = 0.5) => {
      const total = baseData.length;
      if (total <= MIN_ZOOM_WEEKS) return;
      setZoom((prev) => {
        const [curStart, curEnd] = prev ?? [0, total - 1];
        const curLen = curEnd - curStart + 1;
        const nextLen = Math.round(curLen * factor);
        if (nextLen >= total) return null;
        const clampedLen = Math.max(MIN_ZOOM_WEEKS, Math.min(total, nextLen));
        const anchor = curStart + Math.round((curLen - 1) * ratio);
        let nextStart = Math.round(anchor - (clampedLen - 1) * ratio);
        let nextEnd = nextStart + clampedLen - 1;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = clampedLen - 1;
        }
        if (nextEnd >= total) {
          nextEnd = total - 1;
          nextStart = total - clampedLen;
        }
        return [nextStart, nextEnd];
      });
    },
    [baseData.length]
  );

  const handlePan = useCallback(
    (deltaRatio: number) => {
      const total = baseData.length;
      setZoom((prev) => {
        if (!prev) return null;
        const [curStart, curEnd] = prev;
        const len = curEnd - curStart + 1;
        const shift = Math.round(deltaRatio * len);
        if (shift === 0) return prev;
        let nextStart = curStart + shift;
        let nextEnd = curEnd + shift;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = len - 1;
        }
        if (nextEnd >= total) {
          nextEnd = total - 1;
          nextStart = total - len;
        }
        return [nextStart, nextEnd];
      });
    },
    [baseData.length]
  );

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0.5;
      handleZoom(e.deltaY < 0 ? 0.82 : 1.22, ratio);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [handleZoom, expanded]);

  const priceDomain = useMemo<[number, number] | ['auto', 'auto']>(() => {
    const vals = data.map((d) => d.price).filter((v): v is number => v !== null);
    if (vals.length < 2) return ['auto', 'auto'];
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const mid = (lo + hi) / 2;
    const half = Math.max((hi - lo) / 2, Math.abs(mid) * 0.01 || 1) * 1.05 * priceScale;
    return [mid - half, mid + half];
  }, [data, priceScale]);

  const latest = points[points.length - 1];
  const currentPhase = latest?.oscPhase ? OSC_PHASE_META[latest.oscPhase] : null;
  const uniqueMeta = useMemo(
    () => Array.from(new Map(compositeMeta.map((w) => [w.key, w])).values()),
    [compositeMeta]
  );
  const weightSummary = compositeMeta
    .map((w) => `${w.label} ${w.metric} (${w.weight > 0 ? '+' : '−'}${Math.round(Math.abs(w.weight) * 100)}%)`)
    .join(' · ');

  const isZoomed = zoom !== null;

  const chartBox = (
    <div
      ref={boxRef}
      onTouchStart={(e) => {
        if (e.touches.length === 2) {
          pinchDist.current = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
        } else if (e.touches.length === 1 && isZoomed) {
          dragX.current = e.touches[0].clientX;
        }
      }}
      onTouchMove={(e) => {
        const el = boxRef.current;
        if (!el) return;
        if (e.touches.length === 2 && pinchDist.current !== null) {
          const dist = Math.hypot(
            e.touches[0].clientX - e.touches[1].clientX,
            e.touches[0].clientY - e.touches[1].clientY
          );
          if (dist > 0 && Math.abs(dist - pinchDist.current) > 4) {
            const rect = el.getBoundingClientRect();
            const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (midX - rect.left) / rect.width)) : 0.5;
            handleZoom(pinchDist.current / dist, ratio);
            pinchDist.current = dist;
          }
        } else if (e.touches.length === 1 && isZoomed && dragX.current !== null) {
          const rect = el.getBoundingClientRect();
          const dx = e.touches[0].clientX - dragX.current;
          if (rect.width > 0 && Math.abs(dx) > 6) {
            handlePan(-dx / rect.width);
            dragX.current = e.touches[0].clientX;
          }
        }
      }}
      onTouchEnd={() => {
        pinchDist.current = null;
        dragX.current = null;
      }}
      onMouseDown={(e) => {
        if (!isZoomed || e.button !== 0) return;
        dragX.current = e.clientX;
      }}
      onMouseMove={(e) => {
        if (!isZoomed || dragX.current === null || !boxRef.current) return;
        const rect = boxRef.current.getBoundingClientRect();
        const dx = e.clientX - dragX.current;
        if (rect.width > 0 && Math.abs(dx) > 6) {
          handlePan(-dx / rect.width);
          dragX.current = e.clientX;
        }
      }}
      onMouseUp={() => {
        dragX.current = null;
      }}
      onMouseLeave={() => {
        dragX.current = null;
      }}
      style={{ touchAction: 'pan-y' }}
      className={`relative rounded-lg border border-line bg-surface p-3 select-none ${
        isZoomed ? 'cursor-grab active:cursor-grabbing' : ''
      } ${expanded ? 'flex h-full flex-col' : ''}`}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted">
          {expanded ? 'Market Cycle Oscillator · ' : ''}Pinch or Ctrl+scroll to zoom
          {priceOn ? ' · drag right axis to scale price' : ''}
          {isZoomed ? ' · drag to pan' : ''}
        </span>
        <div className="flex items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => handleZoom(0.75, 0.5)}
            title="Zoom in"
            className="rounded border border-line bg-bg/80 px-1.5 py-0.5 text-muted hover:text-fg"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => handleZoom(1.33, 0.5)}
            title="Zoom out"
            className="rounded border border-line bg-bg/80 px-1.5 py-0.5 text-muted hover:text-fg"
          >
            −
          </button>
          {(isZoomed || priceScale !== 1) && (
            <button
              type="button"
              onClick={() => {
                setZoom(null);
                setPriceScale(1);
              }}
              className="rounded border border-line bg-bg/80 px-2 py-0.5 text-accent hover:text-fg"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Close (Esc)' : 'Enlarge chart'}
            className="rounded border border-line bg-bg/80 px-2 py-0.5 text-muted hover:text-fg"
          >
            {expanded ? 'Close' : '⤢'}
          </button>
        </div>
      </div>

      <div className={`relative ${expanded ? 'flex-1 min-h-0' : 'h-80 sm:h-96'}`}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceOn ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceLine yAxisId="left" y={0} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.55} />
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis
              yAxisId="left"
              domain={[-100, 100]}
              ticks={[-100, -50, 0, 50, 100]}
              interval={0}
              width={48}
              {...axis}
            />
            {priceOn && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={priceDomain}
                allowDataOverflow
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload as ChartPoint;
                if (pt.osc === null && pt.algo === null && pt.insider === null && pt.price === null) return null;
                const meta = pt.oscPhase ? OSC_PHASE_META[pt.oscPhase] : null;
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {showCot && meta && (
                      <div className="mb-1 font-semibold" style={{ color: meta.color }}>
                        {meta.label}
                      </div>
                    )}
                    {showCot && pt.osc !== null && (
                      <div className="font-semibold num" style={{ color: '#a855f7' }}>
                        COT: {fmtSigned(pt.osc, 1)}
                        {pt.oscDelta4 !== null && (
                          <span className="ml-1.5 font-normal text-muted">Δ4W {fmtSigned(pt.oscDelta4, 1)}</span>
                        )}
                      </div>
                    )}
                    {algoOn && pt.algo !== null && (
                      <div className="font-semibold num" style={{ color: '#06b6d4' }}>
                        Algos: {fmtSigned(pt.algo, 1)}
                        {pt.ctaPct !== null && pt.volAlloc !== null && (
                          <span className="ml-1.5 font-normal text-muted">
                            CTA {fmtSigned(pt.ctaPct)}% · VolCtrl {pt.volAlloc}%
                          </span>
                        )}
                      </div>
                    )}
                    {insiderOn && pt.insider !== null && (
                      <div className="font-semibold num" style={{ color: '#f59e0b' }}>
                        Insiders: {fmtSigned(pt.insider, 1)}
                        {(pt.insiderBuyPct !== null || pt.dixPct !== null) && (
                          <span className="ml-1.5 font-normal text-muted">
                            {pt.insiderBuyPct !== null ? `Form4 ${pt.insiderBuyPct.toFixed(1)}% buy` : ''}
                            {pt.insiderBuyPct !== null && pt.dixPct !== null ? ' · ' : ''}
                            {pt.dixPct !== null ? `DIX ${pt.dixPct.toFixed(1)}%` : ''}
                          </span>
                        )}
                      </div>
                    )}
                    {priceOn && pt.price !== null && (
                      <div className="mt-0.5 font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                    )}
                    {showCot && (
                      <div className="mt-1 space-y-0.5 num text-muted">
                        {uniqueMeta.map((w) => {
                          const v = pt[w.key];
                          if (typeof v !== 'number') return null;
                          return (
                            <div key={w.key}>
                              {w.label}: {fmtSigned(v, 1)}% OI
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }}
            />
            {showCot && (
              <Line
                yAxisId="left"
                dataKey="osc"
                name="COT"
                stroke="#a855f7"
                strokeWidth={2.75}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            )}
            {algoOn && (
              <Line
                yAxisId="left"
                dataKey="algo"
                name="Algos"
                stroke="#06b6d4"
                strokeWidth={2.25}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            )}
            {insiderOn && (
              <Line
                yAxisId="left"
                dataKey="insider"
                name="Insiders"
                stroke="#f59e0b"
                strokeWidth={2.25}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            )}
            {priceOn && (
              <Line
                yAxisId="right"
                dataKey="price"
                name="Price"
                stroke="rgb(var(--fg))"
                strokeOpacity={0.8}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
                connectNulls={!hasHiatus}
              />
            )}
          </LineChart>
        </ResponsiveContainer>

        {priceOn && (
          <div
            title="Hold and drag up/down to stretch or squeeze price (double-click to reset)"
            style={{ touchAction: 'none' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              axisDragY.current = e.clientY;
            }}
            onPointerMove={(e) => {
              if (axisDragY.current === null) return;
              e.stopPropagation();
              const dy = e.clientY - axisDragY.current;
              axisDragY.current = e.clientY;
              if (dy !== 0) setPriceScale((s) => Math.min(10, Math.max(0.2, s * Math.exp(dy * 0.008))));
            }}
            onPointerUp={(e) => {
              if (axisDragY.current === null) return;
              e.stopPropagation();
              axisDragY.current = null;
            }}
            onPointerCancel={() => {
              axisDragY.current = null;
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setPriceScale(1);
            }}
            className="absolute right-0 top-0 bottom-5 z-10 w-14 cursor-ns-resize rounded transition-colors hover:bg-fg/5 active:bg-fg/10"
          />
        )}
      </div>
    </div>
  );

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Market Cycle Oscillator</h2>
          {currentPhase && (
            <span
              className="rounded px-2 py-0.5 text-xs font-medium"
              style={{ background: `${currentPhase.color}22`, color: currentPhase.color }}
            >
              {currentPhase.label}
            </span>
          )}
          {latest?.osc !== null && latest?.osc !== undefined && (
            <span className="text-xs font-semibold num" style={{ color: '#a855f7' }}>
              COT {fmtSigned(latest.osc, 1)}
            </span>
          )}
          {hasAlgo && latest?.algo !== null && latest?.algo !== undefined && (
            <span className="text-xs font-semibold num" style={{ color: '#06b6d4' }}>
              · Algos {fmtSigned(latest.algo, 1)}
            </span>
          )}
          {hasInsider && latest?.insider !== null && latest?.insider !== undefined && (
            <span className="text-xs font-semibold num" style={{ color: '#f59e0b' }}>
              · Insiders {fmtSigned(latest.insider, 1)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap rounded-lg border border-line p-0.5 text-sm">
            {RANGES.map((r) => (
              <button
                key={r.label}
                onClick={() => {
                  setRange(r.label);
                  setZoom(null);
                }}
                className={`rounded-md px-2.5 py-1 ${range === r.label ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
              >
                {r.label}
              </button>
            ))}
            <button
              onClick={() => {
                setRange('Custom');
                setZoom(null);
              }}
              className={`rounded-md px-2.5 py-1 ${range === 'Custom' ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
            >
              Custom
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {hasTriad && (
          <TogglePill
            active={showCot}
            onClick={() => setShowCot((v) => !v)}
            color="#a855f7"
            label="COT (Funds / Dealers)"
            title="CFTC TFF denoised 10W SuperSmoother"
          />
        )}
        {hasAlgo && (
          <TogglePill
            active={showAlgo}
            onClick={() => setShowAlgo((v) => !v)}
            color="#06b6d4"
            label="Algos (CTA + VolCtrl + GEX)"
            title="Systematic CTA trend + Vol-Control + Options Dealer Gamma (−100 dumped/short, +100 max long)"
          />
        )}
        {hasInsider && (
          <TogglePill
            active={showInsider}
            onClick={() => setShowInsider((v) => !v)}
            color="#f59e0b"
            label="Insiders (SEC Form 4 + DIX)"
            title="SEC Form 4 open-market buy/sell ratio + Dark-Pool DIX (−100 heavy buying/accumulation, +100 heavy selling/distribution)"
          />
        )}
        {hasPrice && (
          <button
            type="button"
            onClick={() => setShowPrice((v) => !v)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
              showPrice ? 'border-line text-fg' : 'border-transparent text-muted opacity-45 hover:opacity-75'
            }`}
          >
            <span className="h-0.5 w-3 bg-fg" />
            Price
          </button>
        )}
      </div>

      <p className="-mt-1 text-xs text-muted">
        {hasTriad
          ? 'All 3 participants share −100 (Accumulation / Bullish edge) to +100 (Distribution / Top risk). COT: ' +
            weightSummary +
            '.'
          : `Denoised 10W SuperSmoother (−100 to +100): ${weightSummary}. ≤ −50 Accumulation · ≥ +50 Distribution.`}
      </p>

      {range === 'Custom' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
          <label className="flex items-center gap-1.5 text-muted">
            From
            <input
              type="date"
              value={customFrom}
              min={minDate}
              max={customTo || maxDate}
              onChange={(e) => {
                setCustomFrom(e.target.value);
                setZoom(null);
              }}
              className="rounded border border-line bg-bg px-2 py-1 text-fg"
            />
          </label>
          <label className="flex items-center gap-1.5 text-muted">
            To
            <input
              type="date"
              value={customTo}
              min={customFrom || minDate}
              max={maxDate}
              onChange={(e) => {
                setCustomTo(e.target.value);
                setZoom(null);
              }}
              className="rounded border border-line bg-bg px-2 py-1 text-fg"
            />
          </label>
          <span className="text-muted">{data.length} weeks shown</span>
        </div>
      )}

      {expanded ? (
        <div className="fixed inset-0 z-50 bg-bg/90 p-3 backdrop-blur-sm sm:p-6">
          <div className="mx-auto h-full max-w-[1600px]">{chartBox}</div>
        </div>
      ) : (
        chartBox
      )}
    </section>
  );
}
