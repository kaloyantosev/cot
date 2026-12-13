'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CompositePhase, CompositeWeight, FuelRegime, StructuralFactorMeta } from '@/lib/cot';
import { fmtInt, fmtPrice, fmtPriceAxis, fmtSigned } from '@/lib/format';

export type ChartPoint = {
  d: string;
  price: number | null;
  // Chart 1: Zero-lag 4W ZLEMA + Capital-Flow Fuel + Equity Triad
  osc: number | null;
  oscDelta4: number | null;
  oscPhase: CompositePhase | null;
  fuel: FuelRegime | null;
  oiChg4Pct: number | null;
  algo: number | null;
  insider: number | null;
  ctaPct: number | null;
  volAlloc: number | null;
  insiderBuyPct: number | null;
  dixPct: number | null;
  // Chart 2: Gross Long vs Gross Short (% OI, 0w smoothing)
  grossLongPct: number | null;
  grossShortPct: number | null;
  grossLong: number | null;
  grossShort: number | null;
  lsRatio: number | null;
  hedgerNetPct: number | null;
  grossLongZ: number | null;
  grossShortZ: number | null;
  // Chart 3: KRT Split (Slow Structural Tailwind Z + Fast Effort-vs-Result Divergence Z)
  krtStructZ: number | null;
  effortDivZ: number | null;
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

const FUEL_META: Record<FuelRegime, { color: string; hint: string }> = {
  'Fresh Longs': { color: '#10b981', hint: 'Price ↑ · OI ↑ · Gross Longs ↑ (trend has new-money fuel)' },
  'Short Squeeze Fuel': { color: '#06b6d4', hint: 'Price ↓ · OI ↑ · Gross Shorts ↑ (crowded shorts building squeeze fuel)' },
  'Short Covering': { color: '#f59e0b', hint: 'Price ↑ · OI ↓ · Gross Shorts ↓ (hollow rally running on short exits)' },
  'Blow-off Risk': { color: '#ef4444', hint: 'Short-covering rally into extreme hedger selling (0w top warning)' },
  'Long Flush': { color: '#a855f7', hint: 'Price ↓ · OI ↓ · Gross Longs ↓ (forced long liquidation / flush)' },
  Balanced: { color: '#94a3b8', hint: 'Mixed open interest and gross positioning flow' },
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
  lineStyle = 'dot',
}: {
  active: boolean;
  onClick: () => void;
  color: string;
  label: string;
  title?: string;
  lineStyle?: 'dot' | 'line' | 'bar';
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
      {lineStyle === 'line' ? (
        <span className="h-0.5 w-3" style={{ background: color }} />
      ) : lineStyle === 'bar' ? (
        <span className="flex items-end gap-px" aria-hidden>
          <span className="h-2 w-1 rounded-[1px] bg-up" />
          <span className="h-2.5 w-1 rounded-[1px] bg-down" />
        </span>
      ) : (
        <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      )}
      {label}
    </button>
  );
}

/**
 * Reusable interactive chart frame: independent zoom, pan, fullscreen modal,
 * and right-axis vertical Price drag-scaling per chart.
 */
function ChartShell({
  title,
  baseData,
  resetSignal,
  priceOn,
  heightClass = 'h-72 sm:h-80',
  children,
}: {
  title: string;
  baseData: ChartPoint[];
  resetSignal: string;
  priceOn: boolean;
  heightClass?: string;
  children: (ctx: {
    data: ChartPoint[];
    priceDomain: [number, number] | ['auto', 'auto'];
    hasHiatus: boolean;
  }) => React.ReactNode;
}) {
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [priceScale, setPriceScale] = useState(1);

  const boxRef = useRef<HTMLDivElement>(null);
  const pinchDist = useRef<number | null>(null);
  const dragX = useRef<number | null>(null);
  const axisDragY = useRef<number | null>(null);

  useEffect(() => {
    setZoom(null);
  }, [resetSignal]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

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

  const isZoomed = zoom !== null;

  const box = (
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
          {expanded ? `${title} · ` : ''}Pinch or Ctrl+scroll to zoom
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

      <div className={`relative ${expanded ? 'flex-1 min-h-0' : heightClass}`}>
        <ResponsiveContainer>{children({ data, priceDomain, hasHiatus }) as React.ReactElement}</ResponsiveContainer>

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

  if (expanded) {
    return (
      <div className="fixed inset-0 z-50 bg-bg/90 p-3 backdrop-blur-sm sm:p-6">
        <div className="mx-auto h-full max-w-[1600px]">{box}</div>
      </div>
    );
  }
  return box;
}

export default function Charts({
  points,
  compositeMeta,
  primaryLabel,
  hedgerLabel,
  structMeta,
}: {
  points: ChartPoint[];
  compositeMeta: CompositeWeight[];
  primaryLabel: string;
  hedgerLabel: string;
  structMeta: StructuralFactorMeta;
}) {
  const minDate = points[0]?.d ?? '';
  const maxDate = points[points.length - 1]?.d ?? '';
  const defaultFrom = points[Math.max(0, points.length - 156)]?.d ?? minDate;

  const [range, setRange] = useState<RangeKey>('3Y');
  const [customFrom, setCustomFrom] = useState(defaultFrom);
  const [customTo, setCustomTo] = useState(maxDate);

  // Chart 1 toggles
  const [showCot, setShowCot] = useState(true);
  const [showAlgo, setShowAlgo] = useState(true);
  const [showInsider, setShowInsider] = useState(true);
  const [showPrice1, setShowPrice1] = useState(true);

  // Chart 2 toggles (Gross Long vs Gross Short)
  const [showGrossL, setShowGrossL] = useState(true);
  const [showGrossS, setShowGrossS] = useState(true);
  const [showHedgerNet, setShowHedgerNet] = useState(true);
  const [showPrice2, setShowPrice2] = useState(true);

  // Chart 3 toggles (KRT Split: Effort-vs-Result + Structural Tailwind)
  const [showEffortDiv, setShowEffortDiv] = useState(true);
  const [showStructLine, setShowStructLine] = useState(true);
  const [showPrice3, setShowPrice3] = useState(true);

  const hasPrice = useMemo(() => points.some((p) => p.price !== null), [points]);
  const hasAlgo = useMemo(() => points.some((p) => p.algo !== null), [points]);
  const hasInsider = useMemo(() => points.some((p) => p.insider !== null), [points]);
  const hasTriad = hasAlgo || hasInsider;

  const price1On = hasPrice && showPrice1;
  const price2On = hasPrice && showPrice2;
  const price3On = hasPrice && showPrice3;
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
          fuel: null,
          oiChg4Pct: null,
          algo: null,
          insider: null,
          ctaPct: null,
          volAlloc: null,
          insiderBuyPct: null,
          dixPct: null,
          grossLongPct: null,
          grossShortPct: null,
          grossLong: null,
          grossShort: null,
          lsRatio: null,
          hedgerNetPct: null,
          grossLongZ: null,
          grossShortZ: null,
          krtStructZ: null,
          effortDivZ: null,
        });
      }
      out.push(slice[i]);
    }
    return out;
  }, [points, range, customFrom, customTo, minDate, maxDate]);

  const resetSignal = `${range}|${customFrom}|${customTo}`;

  const latest = points[points.length - 1];
  const currentPhase = latest?.oscPhase ? OSC_PHASE_META[latest.oscPhase] : null;
  const currentFuel = latest?.fuel ? FUEL_META[latest.fuel] : null;

  const uniqueMeta = useMemo(
    () => Array.from(new Map(compositeMeta.map((w) => [w.key, w])).values()),
    [compositeMeta]
  );
  const weightSummary = compositeMeta
    .map((w) => `${w.label} ${w.metric} (${w.weight > 0 ? '+' : '−'}${Math.round(Math.abs(w.weight) * 100)}%)`)
    .join(' · ');

  const structBias =
    latest?.krtStructZ === null || latest?.krtStructZ === undefined
      ? null
      : latest.krtStructZ >= 0.75
      ? { label: 'Bullish Tailwind', color: '#10b981' }
      : latest.krtStructZ <= -0.75
      ? { label: 'Bearish Headwind', color: '#ef4444' }
      : { label: 'Neutral Tailwind', color: '#94a3b8' };

  return (
    <div className="space-y-8">
      {/* Shared Timeframe Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3.5 py-2.5">
        <span className="font-mono text-xs uppercase tracking-wider text-muted">
          Window · {baseData.filter((p) => p.d !== '').length} weeks
        </span>
        <div className="flex flex-wrap rounded-lg border border-line p-0.5 text-xs font-mono">
          {RANGES.map((r) => (
            <button
              key={r.label}
              type="button"
              onClick={() => setRange(r.label)}
              className={`rounded-md px-2.5 py-1 ${range === r.label ? 'bg-fg text-bg font-medium' : 'text-muted hover:text-fg'}`}
            >
              {r.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setRange('Custom')}
            className={`rounded-md px-2.5 py-1 ${range === 'Custom' ? 'bg-fg text-bg font-medium' : 'text-muted hover:text-fg'}`}
          >
            Custom
          </button>
        </div>
      </div>

      {range === 'Custom' && (
        <div className="-mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-3.5 py-2 text-xs">
          <label className="flex items-center gap-1.5 text-muted">
            From
            <input
              type="date"
              value={customFrom}
              min={minDate}
              max={customTo || maxDate}
              onChange={(e) => setCustomFrom(e.target.value)}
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
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded border border-line bg-bg px-2 py-1 text-fg"
            />
          </label>
        </div>
      )}

      {/* ─── CHART 1: Capital-Flow Structure & Zero-Lag 4W ZLEMA ─── */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">
              <span className="mr-1.5 font-mono text-xs text-muted">01</span>
              Capital-Flow Structure &amp; Zero-Lag Cycle
            </h2>
            {latest?.fuel && currentFuel && (
              <span
                title={currentFuel.hint}
                className="rounded border px-2 py-0.5 font-mono text-[11px] font-medium"
                style={{
                  borderColor: `${currentFuel.color}44`,
                  background: `${currentFuel.color}18`,
                  color: currentFuel.color,
                }}
              >
                {latest.fuel}
              </span>
            )}
            {currentPhase && (
              <span
                className="rounded px-2 py-0.5 font-mono text-[11px] font-medium"
                style={{ background: `${currentPhase.color}1c`, color: currentPhase.color }}
              >
                {currentPhase.label}
              </span>
            )}
            {latest?.osc !== null && latest?.osc !== undefined && (
              <span className="font-mono text-xs font-semibold num" style={{ color: '#a855f7' }}>
                COT {fmtSigned(latest.osc, 1)}
              </span>
            )}
            {hasAlgo && latest?.algo !== null && latest?.algo !== undefined && (
              <span className="font-mono text-xs font-semibold num" style={{ color: '#06b6d4' }}>
                · Algos {fmtSigned(latest.algo, 1)}
              </span>
            )}
            {hasInsider && latest?.insider !== null && latest?.insider !== undefined && (
              <span className="font-mono text-xs font-semibold num" style={{ color: '#f59e0b' }}>
                · Insiders {fmtSigned(latest.insider, 1)}
              </span>
            )}
            {latest?.oiChg4Pct !== null && latest?.oiChg4Pct !== undefined && (
              <span className="font-mono text-xs text-muted num">· OI Δ4W {fmtSigned(latest.oiChg4Pct, 1)}%</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasTriad && (
            <TogglePill
              active={showCot}
              onClick={() => setShowCot((v) => !v)}
              color="#a855f7"
              label="COT (4W ZLEMA)"
              title="Zero-lag 4-week ZLEMA multi-participant positioning (1–2w turn lag)"
            />
          )}
          {hasAlgo && (
            <TogglePill
              active={showAlgo}
              onClick={() => setShowAlgo((v) => !v)}
              color="#06b6d4"
              label="Algos (CTA + VolCtrl + GEX)"
              title="Systematic CTA trend + Vol-Control + Options Dealer Gamma"
            />
          )}
          {hasInsider && (
            <TogglePill
              active={showInsider}
              onClick={() => setShowInsider((v) => !v)}
              color="#f59e0b"
              label="Insiders (SEC Form 4 + DIX)"
              title="SEC Form 4 open-market buy/sell ratio + Dark-Pool DIX"
            />
          )}
          {hasPrice && (
            <TogglePill
              active={showPrice1}
              onClick={() => setShowPrice1((v) => !v)}
              color="rgb(var(--fg))"
              label="Price"
              lineStyle="line"
            />
          )}
        </div>

        <p className="text-xs text-muted">
          Zero-lag 4W ZLEMA (−100 Accumulation to +100 Distribution, 1–2w turn lag) + 0w Price×OI×Gross fuel state:{' '}
          {weightSummary}.
        </p>

        <ChartShell
          title="01 · Capital-Flow & Zero-Lag Cycle"
          baseData={baseData}
          resetSignal={resetSignal}
          priceOn={price1On}
          heightClass="h-80 sm:h-96"
        >
          {({ data, priceDomain, hasHiatus }) => (
            <LineChart data={data} margin={{ top: 8, right: price1On ? 4 : 8, bottom: 0, left: -8 }}>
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
              {price1On && (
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
                  if (!pt.d) return null;
                  const meta = pt.oscPhase ? OSC_PHASE_META[pt.oscPhase] : null;
                  const fMeta = pt.fuel ? FUEL_META[pt.fuel] : null;
                  return (
                    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                      <div className="mb-1 font-mono text-muted">{label}</div>
                      {pt.fuel && fMeta && (
                        <div className="mb-1 font-mono font-semibold" style={{ color: fMeta.color }}>
                          Fuel: {pt.fuel}
                          {pt.oiChg4Pct !== null && (
                            <span className="ml-1.5 font-normal text-muted">OI Δ4W {fmtSigned(pt.oiChg4Pct, 1)}%</span>
                          )}
                        </div>
                      )}
                      {showCot && meta && (
                        <div className="mb-0.5 font-semibold" style={{ color: meta.color }}>
                          {meta.label}
                        </div>
                      )}
                      {showCot && pt.osc !== null && (
                        <div className="font-mono font-semibold num" style={{ color: '#a855f7' }}>
                          COT 4W ZLEMA: {fmtSigned(pt.osc, 1)}
                          {pt.oscDelta4 !== null && (
                            <span className="ml-1.5 font-normal text-muted">Δ4W {fmtSigned(pt.oscDelta4, 1)}</span>
                          )}
                        </div>
                      )}
                      {algoOn && pt.algo !== null && (
                        <div className="font-mono font-semibold num" style={{ color: '#06b6d4' }}>
                          Algos: {fmtSigned(pt.algo, 1)}
                          {pt.ctaPct !== null && pt.volAlloc !== null && (
                            <span className="ml-1.5 font-normal text-muted">
                              CTA {fmtSigned(pt.ctaPct)}% · VolCtrl {pt.volAlloc}%
                            </span>
                          )}
                        </div>
                      )}
                      {insiderOn && pt.insider !== null && (
                        <div className="font-mono font-semibold num" style={{ color: '#f59e0b' }}>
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
                      {price1On && pt.price !== null && (
                        <div className="mt-0.5 font-mono font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                      )}
                      {showCot && (
                        <div className="mt-1 space-y-0.5 font-mono text-[11px] num text-muted">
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
                  strokeWidth={2.5}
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
                  strokeWidth={2}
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
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              )}
              {price1On && (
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
          )}
        </ChartShell>
      </section>

      {/* ─── CHART 2: Unsmoothed Gross Long vs. Gross Short ("Squeeze & Dry Powder") ─── */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">
            <span className="mr-1.5 font-mono text-xs text-muted">02</span>
            Gross Long vs. Gross Short (Squeeze &amp; Dry Powder)
          </h2>
          {latest?.grossLongPct !== null && latest?.grossLongPct !== undefined && (
            <span className="font-mono text-xs font-semibold text-up num">
              L {latest.grossLongPct.toFixed(1)}% OI
              {latest.grossLongZ !== null && ` (${fmtSigned(latest.grossLongZ, 1)}σ)`}
            </span>
          )}
          {latest?.grossShortPct !== null && latest?.grossShortPct !== undefined && (
            <span className="font-mono text-xs font-semibold text-down num">
              · S {latest.grossShortPct.toFixed(1)}% OI
              {latest.grossShortZ !== null && ` (${fmtSigned(latest.grossShortZ, 1)}σ)`}
            </span>
          )}
          {latest?.lsRatio !== null && latest?.lsRatio !== undefined && (
            <span className="font-mono text-xs text-muted num">· L/S {latest.lsRatio.toFixed(2)}×</span>
          )}
          {latest?.hedgerNetPct !== null && latest?.hedgerNetPct !== undefined && (
            <span className="font-mono text-xs num" style={{ color: '#a855f7' }}>
              · {hedgerLabel} {fmtSigned(latest.hedgerNetPct, 1)}%
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <TogglePill
            active={showGrossL}
            onClick={() => setShowGrossL((v) => !v)}
            color="#10b981"
            label={`${primaryLabel} Gross Long (% OI)`}
          />
          <TogglePill
            active={showGrossS}
            onClick={() => setShowGrossS((v) => !v)}
            color="#ef4444"
            label={`${primaryLabel} Gross Short (% OI)`}
          />
          <TogglePill
            active={showHedgerNet}
            onClick={() => setShowHedgerNet((v) => !v)}
            color="#a855f7"
            label={`${hedgerLabel} Net (% OI)`}
          />
          {hasPrice && (
            <TogglePill
              active={showPrice2}
              onClick={() => setShowPrice2((v) => !v)}
              color="rgb(var(--fg))"
              label="Price"
              lineStyle="line"
            />
          )}
        </div>

        <p className="text-xs text-muted">
          Zero netting, zero smoothing (0w lag). Rising Gross Longs fuel trends; collapsed Gross Shorts leave no squeeze
          cushion; spiking Gross Shorts build short-covering fuel.
        </p>

        <ChartShell
          title="02 · Gross Long vs. Gross Short"
          baseData={baseData}
          resetSignal={resetSignal}
          priceOn={price2On}
        >
          {({ data, priceDomain, hasHiatus }) => (
            <LineChart data={data} margin={{ top: 8, right: price2On ? 4 : 8, bottom: 0, left: -4 }}>
              {grid}
              <ReferenceLine yAxisId="left" y={0} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.5} />
              <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
              <YAxis
                yAxisId="left"
                domain={['auto', 'auto']}
                tickFormatter={(v: number) => `${v}%`}
                width={48}
                {...axis}
              />
              {price2On && (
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
                  if (!pt.d) return null;
                  return (
                    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm font-mono">
                      <div className="mb-1 text-muted">{label}</div>
                      {showGrossL && pt.grossLongPct !== null && (
                        <div className="font-semibold text-up num">
                          Gross Long: {pt.grossLongPct.toFixed(1)}% OI
                          {pt.grossLong !== null && (
                            <span className="ml-1.5 font-normal text-muted">({fmtInt(pt.grossLong)})</span>
                          )}
                        </div>
                      )}
                      {showGrossS && pt.grossShortPct !== null && (
                        <div className="font-semibold text-down num">
                          Gross Short: {pt.grossShortPct.toFixed(1)}% OI
                          {pt.grossShort !== null && (
                            <span className="ml-1.5 font-normal text-muted">({fmtInt(pt.grossShort)})</span>
                          )}
                        </div>
                      )}
                      {pt.lsRatio !== null && (
                        <div className="text-muted num">
                          L/S Ratio: {pt.lsRatio.toFixed(2)}×
                          {pt.oiChg4Pct !== null && ` · OI Δ4W ${fmtSigned(pt.oiChg4Pct, 1)}%`}
                        </div>
                      )}
                      {showHedgerNet && pt.hedgerNetPct !== null && (
                        <div className="font-semibold num" style={{ color: '#a855f7' }}>
                          {hedgerLabel} Net: {fmtSigned(pt.hedgerNetPct, 1)}% OI
                        </div>
                      )}
                      {price2On && pt.price !== null && (
                        <div className="mt-0.5 font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                      )}
                    </div>
                  );
                }}
              />
              {showGrossL && (
                <Line
                  yAxisId="left"
                  dataKey="grossLongPct"
                  name="Gross Long"
                  stroke="#10b981"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              )}
              {showGrossS && (
                <Line
                  yAxisId="left"
                  dataKey="grossShortPct"
                  name="Gross Short"
                  stroke="#ef4444"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              )}
              {showHedgerNet && (
                <Line
                  yAxisId="left"
                  dataKey="hedgerNetPct"
                  name="Hedger Net"
                  stroke="#a855f7"
                  strokeWidth={1.75}
                  strokeDasharray="4 3"
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              )}
              {price2On && (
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
          )}
        </ChartShell>
      </section>

      {/* ─── CHART 3: Kang–Rouwenhorst–Tang Split: Effort-vs-Result Divergence + Structural Tailwind ─── */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">
            <span className="mr-1.5 font-mono text-xs text-muted">03</span>
            Effort-vs-Result Divergence &amp; Structural Tailwind
          </h2>
          {structBias && latest?.krtStructZ !== null && latest?.krtStructZ !== undefined && (
            <span
              title={`${structMeta.label} (${structMeta.window}, 20Y edge: ${structMeta.edge13W})`}
              className="rounded border px-2 py-0.5 font-mono text-[11px] font-medium num"
              style={{
                borderColor: `${structBias.color}44`,
                background: `${structBias.color}18`,
                color: structBias.color,
              }}
            >
              {structBias.label} ({fmtSigned(latest.krtStructZ, 1)}σ)
            </span>
          )}
          {latest?.effortDivZ !== null && latest?.effortDivZ !== undefined && (
            <span
              className={`font-mono text-xs font-semibold num ${
                latest.effortDivZ <= -1 ? 'text-up' : latest.effortDivZ >= 1 ? 'text-down' : 'text-muted'
              }`}
            >
              · 4W Effort Div {fmtSigned(latest.effortDivZ, 2)}σ
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <TogglePill
            active={showEffortDiv}
            onClick={() => setShowEffortDiv((v) => !v)}
            color="#10b981"
            label="4W Effort-vs-Result Divergence (bars)"
            title="4W Speculative Flow Z minus 4W Price Return Z (green < 0 = Absorption Bottom, red > 0 = Exhaustion Top)"
            lineStyle="bar"
          />
          <TogglePill
            active={showStructLine}
            onClick={() => setShowStructLine((v) => !v)}
            color="#3b82f6"
            label={`Structural Tailwind: ${structMeta.label} ${structMeta.window}`}
            title={`Kang–Rouwenhorst–Tang slow risk premium (${structMeta.edge13W}). Positive = Bullish Tailwind, Negative = Bearish Headwind.`}
          />
          {hasPrice && (
            <TogglePill
              active={showPrice3}
              onClick={() => setShowPrice3((v) => !v)}
              color="rgb(var(--fg))"
              label="Price"
              lineStyle="line"
            />
          )}
        </div>

        <p className="text-xs text-muted">
          Splits slow risk premium (blue line: {structMeta.label} {structMeta.window}, {structMeta.edge13W}, &gt;0
          bullish) from fast 4W Effort-vs-Result timing bars (green bars = panic selling absorbed by price; red bars =
          heavy buying stalled by supply).
        </p>

        <ChartShell
          title="03 · Effort-vs-Result Divergence & Structural Tailwind"
          baseData={baseData}
          resetSignal={resetSignal}
          priceOn={price3On}
        >
          {({ data, priceDomain, hasHiatus }) => {
            const zVals = data.flatMap((p) =>
              [showEffortDiv ? p.effortDivZ : null, showStructLine ? p.krtStructZ : null].filter(
                (v): v is number => v !== null
              )
            );
            const maxAbs = Math.max(3, Math.ceil(Math.max(0, ...zVals.map(Math.abs)) * 2) / 2);
            return (
              <ComposedChart data={data} margin={{ top: 8, right: price3On ? 4 : 8, bottom: 0, left: -8 }}>
                {grid}
                <ReferenceLine yAxisId="left" y={0} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.6} />
                <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
                <YAxis
                  yAxisId="left"
                  domain={[-maxAbs, maxAbs]}
                  tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${v}σ`}
                  width={48}
                  {...axis}
                />
                {price3On && (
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
                    if (!pt.d) return null;
                    const divState =
                      pt.effortDivZ === null
                        ? null
                        : pt.effortDivZ <= -1.2
                        ? 'Absorption Bottom'
                        : pt.effortDivZ >= 1.2
                        ? 'Exhaustion / Absorption Top'
                        : 'Flow & Price Aligned';
                    return (
                      <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm font-mono">
                        <div className="mb-1 text-muted">{label}</div>
                        {showEffortDiv && pt.effortDivZ !== null && (
                          <div className={`font-semibold num ${pt.effortDivZ < 0 ? 'text-up' : 'text-down'}`}>
                            Effort Div: {fmtSigned(pt.effortDivZ, 2)}σ
                            {divState && <span className="ml-1.5 font-normal text-muted">({divState})</span>}
                          </div>
                        )}
                        {showStructLine && pt.krtStructZ !== null && (
                          <div className="font-semibold num" style={{ color: '#3b82f6' }}>
                            Tailwind: {fmtSigned(pt.krtStructZ, 2)}σ
                            <span className="ml-1.5 font-normal text-muted">
                              ({pt.krtStructZ >= 0.75 ? 'Bullish' : pt.krtStructZ <= -0.75 ? 'Bearish' : 'Neutral'})
                            </span>
                          </div>
                        )}
                        {price3On && pt.price !== null && (
                          <div className="mt-0.5 font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                        )}
                      </div>
                    );
                  }}
                />
                {showEffortDiv && (
                  <Bar
                    yAxisId="left"
                    dataKey="effortDivZ"
                    name="Effort-vs-Result Div"
                    isAnimationActive={false}
                    maxBarSize={8}
                  >
                    {data.map((pt, idx) => (
                      <Cell
                        key={pt.d || `gap-${idx}`}
                        fill={pt.effortDivZ !== null && pt.effortDivZ < 0 ? '#10b981' : '#ef4444'}
                        fillOpacity={0.72}
                      />
                    ))}
                  </Bar>
                )}
                {showStructLine && (
                  <Line
                    yAxisId="left"
                    dataKey="krtStructZ"
                    name="Structural Tailwind"
                    stroke="#3b82f6"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                    connectNulls={false}
                  />
                )}
                {price3On && (
                  <Line
                    yAxisId="right"
                    dataKey="price"
                    name="Price"
                    stroke="rgb(var(--fg))"
                    strokeOpacity={0.85}
                    strokeWidth={1.5}
                    dot={false}
                    isAnimationActive={false}
                    connectNulls={!hasHiatus}
                  />
                )}
              </ComposedChart>
            );
          }}
        </ChartShell>
      </section>
    </div>
  );
}
