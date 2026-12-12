'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CompositePhase, CompositeWeight, Group } from '@/lib/cot';
import { fmtInt, fmtPrice, fmtPriceAxis, fmtSigned } from '@/lib/format';

export type Extreme52Point = {
  cot52: number | null;
  net52: number;
  low52: number;
  high52: number;
};

export type ChartPoint = {
  d: string;
  price: number | null;
  osc: number | null;
  oscDelta4: number | null;
  oscPhase: CompositePhase | null;
  cycle52: number | null;
  cycle3y: number | null;
} & Record<string, number | string | null>;

type CycleWindow = '52W' | '3Y';
type RangeKey = '3M' | '6M' | '1Y' | '3Y' | '5Y' | 'All' | 'Custom';
type ChartKey = 'cycle' | 'osc';

type MergedPoint = ChartPoint &
  Extreme52Point & {
    cycleVal: number | null;
  };

const OSC_MODE = '__osc__';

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
  { label: 'All', weeks: Infinity },
];

const MIN_ZOOM_WEEKS = 8;

const axis = { stroke: 'rgb(var(--muted))', fontSize: 11, tickLine: false, axisLine: false };
const grid = <CartesianGrid stroke="rgb(var(--line))" strokeDasharray="3 3" vertical={false} />;

const tickDate = (d: string) => {
  const [y, m] = d.split('-');
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1]} ${y.slice(2)}`;
};

function PriceToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
        active ? 'border-line text-fg' : 'border-transparent text-muted opacity-45 hover:opacity-75'
      }`}
    >
      <span className="h-0.5 w-3 bg-fg" />
      Price
    </button>
  );
}

function ChartFrame({
  title,
  heightClass,
  expanded,
  onToggleExpand,
  isZoomed,
  onZoom,
  onPan,
  onResetZoom,
  hasPriceAxis,
  priceScaled,
  onScalePrice,
  onResetPriceScale,
  children,
}: {
  title: string;
  heightClass: string;
  expanded: boolean;
  onToggleExpand: () => void;
  isZoomed: boolean;
  onZoom: (factor: number, ratio?: number) => void;
  onPan: (deltaRatio: number) => void;
  onResetZoom: () => void;
  hasPriceAxis: boolean;
  priceScaled: boolean;
  onScalePrice: (dy: number) => void;
  onResetPriceScale: () => void;
  children: React.ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const pinchDist = useRef<number | null>(null);
  const dragX = useRef<number | null>(null);
  const axisDragY = useRef<number | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const ratio = rect.width > 0 ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0.5;
      onZoom(e.deltaY < 0 ? 0.82 : 1.22, ratio);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [onZoom]);

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      pinchDist.current = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    } else if (e.touches.length === 1 && isZoomed) {
      dragX.current = e.touches[0].clientX;
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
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
        onZoom(pinchDist.current / dist, ratio);
        pinchDist.current = dist;
      }
    } else if (e.touches.length === 1 && isZoomed && dragX.current !== null) {
      const rect = el.getBoundingClientRect();
      const dx = e.touches[0].clientX - dragX.current;
      if (rect.width > 0 && Math.abs(dx) > 6) {
        onPan(-dx / rect.width);
        dragX.current = e.touches[0].clientX;
      }
    }
  };

  const onTouchEnd = () => {
    pinchDist.current = null;
    dragX.current = null;
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (!isZoomed || e.button !== 0) return;
    dragX.current = e.clientX;
  };

  const onMouseMove = (e: React.MouseEvent) => {
    if (!isZoomed || dragX.current === null || !boxRef.current) return;
    const rect = boxRef.current.getBoundingClientRect();
    const dx = e.clientX - dragX.current;
    if (rect.width > 0 && Math.abs(dx) > 6) {
      onPan(-dx / rect.width);
      dragX.current = e.clientX;
    }
  };

  const onMouseUp = () => {
    dragX.current = null;
  };

  const frame = (
    <div
      ref={boxRef}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={onMouseUp}
      style={{ touchAction: 'pan-y' }}
      className={`relative rounded-lg border border-line bg-surface p-3 select-none ${
        isZoomed ? 'cursor-grab active:cursor-grabbing' : ''
      } ${expanded ? 'flex h-full flex-col' : ''}`}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[11px] text-muted">
          {expanded ? `${title} · ` : ''}Pinch or Ctrl+scroll to zoom
          {hasPriceAxis ? ' · drag right axis to scale price' : ''}
          {isZoomed ? ' · drag to pan' : ''}
        </span>
        <div className="flex items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => onZoom(0.75, 0.5)}
            title="Zoom in"
            className="rounded border border-line bg-bg/80 px-1.5 py-0.5 text-muted hover:text-fg"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => onZoom(1.33, 0.5)}
            title="Zoom out"
            className="rounded border border-line bg-bg/80 px-1.5 py-0.5 text-muted hover:text-fg"
          >
            −
          </button>
          {(isZoomed || priceScaled) && (
            <button
              type="button"
              onClick={() => {
                onResetZoom();
                onResetPriceScale();
              }}
              className="rounded border border-line bg-bg/80 px-2 py-0.5 text-accent hover:text-fg"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={onToggleExpand}
            title={expanded ? 'Close (Esc)' : 'Enlarge chart'}
            className="rounded border border-line bg-bg/80 px-2 py-0.5 text-muted hover:text-fg"
          >
            {expanded ? 'Close' : '⤢'}
          </button>
        </div>
      </div>
      <div className={`relative ${expanded ? 'flex-1 min-h-0' : heightClass}`}>
        {children}
        {hasPriceAxis && (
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
              if (dy !== 0) onScalePrice(dy);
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
              onResetPriceScale();
            }}
            className="absolute right-0 top-0 bottom-5 z-10 w-14 cursor-ns-resize rounded transition-colors hover:bg-fg/5 active:bg-fg/10"
          />
        )}
      </div>
    </div>
  );

  if (!expanded) return frame;

  return (
    <div className="fixed inset-0 z-50 bg-bg/90 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto h-full max-w-[1600px]">{frame}</div>
    </div>
  );
}

export default function Charts({
  points,
  extremes52ByGroup,
  index3yByGroup,
  compositeMeta,
  defaultGroupKey,
  groups,
}: {
  points: ChartPoint[];
  extremes52ByGroup: Record<string, Extreme52Point[]>;
  index3yByGroup: Record<string, (number | null)[]>;
  compositeMeta: CompositeWeight[];
  defaultGroupKey: string;
  groups: Group[];
}) {
  const minDate = points[0]?.d ?? '';
  const maxDate = points[points.length - 1]?.d ?? '';
  const defaultFrom = points[Math.max(0, points.length - 156)]?.d ?? minDate;

  const [range, setRange] = useState<RangeKey>('3Y');
  const [customFrom, setCustomFrom] = useState(defaultFrom);
  const [customTo, setCustomTo] = useState(maxDate);
  const [cycleWin, setCycleWin] = useState<CycleWindow>('52W');
  // Default to the research-backed purple Cycle Oscillator; individual groups remain 1 click away.
  const [cycleMode, setCycleMode] = useState<string>(OSC_MODE);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [expanded, setExpanded] = useState<ChartKey | null>(null);
  const [showPrice, setShowPrice] = useState<Record<ChartKey, boolean>>({ cycle: true, osc: true });
  const [priceScale, setPriceScale] = useState<Record<ChartKey, number>>({ cycle: 1, osc: 1 });

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const isOscCycle = cycleMode === OSC_MODE;
  const activeGroup = groups.find((g) => g.key === cycleMode) ?? groups.find((g) => g.key === defaultGroupKey) ?? groups[0];
  const active52 = extremes52ByGroup[activeGroup.key] ?? [];
  const active3y = index3yByGroup[activeGroup.key] ?? [];

  const mergedPoints = useMemo<MergedPoint[]>(() => {
    const is52 = cycleWin === '52W';
    return points.map((p, i) => {
      const ex = active52[i] ?? { cot52: null, net52: 0, low52: 0, high52: 0 };
      const cycleVal = isOscCycle
        ? is52
          ? p.cycle52
          : p.cycle3y
        : is52
        ? ex.cot52
        : active3y[i] ?? null;
      return { ...p, ...ex, cycleVal };
    });
  }, [points, cycleWin, isOscCycle, active52, active3y]);

  const hasPrice = useMemo(() => points.some((p) => p.price !== null), [points]);
  const priceCycle = hasPrice && showPrice.cycle;
  const priceOsc = hasPrice && showPrice.osc;

  const togglePrice = (k: ChartKey) => setShowPrice((s) => ({ ...s, [k]: !s[k] }));
  const selectRange = (r: RangeKey) => {
    setRange(r);
    setZoom(null);
  };

  const baseData = useMemo(() => {
    if (range === 'Custom') {
      const from = customFrom || minDate;
      const to = customTo || maxDate;
      return mergedPoints.filter((p) => p.d >= from && p.d <= to);
    }
    const w = RANGES.find((r) => r.label === range)!.weeks;
    return Number.isFinite(w) ? mergedPoints.slice(-w) : mergedPoints;
  }, [mergedPoints, range, customFrom, customTo, minDate, maxDate]);

  const data = useMemo(() => {
    if (!zoom) return baseData;
    const start = Math.max(0, Math.min(zoom[0], baseData.length - 1));
    const end = Math.max(start, Math.min(zoom[1], baseData.length - 1));
    return baseData.slice(start, end + 1);
  }, [baseData, zoom]);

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

  const resetZoom = useCallback(() => setZoom(null), []);
  const scalePrice = useCallback((k: ChartKey, dy: number) => {
    setPriceScale((s) => ({ ...s, [k]: Math.min(10, Math.max(0.2, s[k] * Math.exp(dy * 0.008))) }));
  }, []);
  const resetPriceScale = useCallback((k: ChartKey) => {
    setPriceScale((s) => ({ ...s, [k]: 1 }));
  }, []);

  const priceBounds = useMemo(() => {
    const vals = data.map((d) => d.price).filter((v): v is number => v !== null);
    if (vals.length < 2) return null;
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const mid = (lo + hi) / 2;
    const baseHalf = Math.max((hi - lo) / 2, Math.abs(mid) * 0.01 || 1) * 1.05;
    return { mid, baseHalf };
  }, [data]);

  const priceDomainFor = (k: ChartKey): [number, number] | ['auto', 'auto'] => {
    if (!priceBounds) return ['auto', 'auto'];
    const half = priceBounds.baseHalf * priceScale[k];
    return [priceBounds.mid - half, priceBounds.mid + half];
  };

  const latest = mergedPoints[mergedPoints.length - 1];
  const spread52 = latest ? latest.high52 - latest.low52 : 0;
  const currentOscPhase = latest?.oscPhase ? OSC_PHASE_META[latest.oscPhase] : null;

  const cycleBadge = useMemo(() => {
    const v = latest?.cycleVal;
    if (v === null || v === undefined) return null;
    if (v <= 15) return { label: 'Accumulation', color: '#10b981' };
    if (v >= 85) return { label: 'Distribution', color: '#ef4444' };
    return { label: 'Mid-cycle', color: '#94a3b8' };
  }, [latest?.cycleVal]);

  const weightSummary = compositeMeta
    .map((w) => `${w.label} ${w.metric} (${w.weight > 0 ? '+' : '−'}${Math.round(Math.abs(w.weight) * 100)}%)`)
    .join(' · ');

  const cycleStroke = isOscCycle ? '#a855f7' : activeGroup.color;
  const cycleName = isOscCycle ? `Cycle Oscillator (${cycleWin})` : `${activeGroup.label} (${cycleWin})`;

  return (
    <section className="space-y-4">
      {/* Shared timeframe toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Positioning Cycle</h2>
          {cycleBadge && (
            <span
              className="rounded px-2 py-0.5 text-xs font-medium"
              style={{ background: `${cycleBadge.color}22`, color: cycleBadge.color }}
            >
              {cycleBadge.label}
            </span>
          )}
          {latest?.cycleVal !== null && latest?.cycleVal !== undefined && (
            <span className="text-xs font-semibold num text-fg">{latest.cycleVal.toFixed(1)}%</span>
          )}
        </div>

        <div className="flex flex-wrap rounded-lg border border-line p-0.5 text-sm">
          {RANGES.map((r) => (
            <button
              key={r.label}
              onClick={() => selectRange(r.label)}
              className={`rounded-md px-2.5 py-1 ${range === r.label ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
            >
              {r.label}
            </button>
          ))}
          <button
            onClick={() => selectRange('Custom')}
            className={`rounded-md px-2.5 py-1 ${range === 'Custom' ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
          >
            Custom
          </button>
        </div>
      </div>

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

      {/* GRAPH 1: Positioning Cycle Oscillator (bold purple) + optional single-group inspection */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setCycleMode(OSC_MODE)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
              isOscCycle
                ? 'border-line bg-surface font-medium text-fg'
                : 'border-transparent text-muted opacity-55 hover:opacity-85'
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: '#a855f7' }} />
            Cycle Oscillator
          </button>
          {groups.map((g) => (
            <button
              key={g.key}
              onClick={() => setCycleMode(g.key)}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
                cycleMode === g.key
                  ? 'border-line bg-surface text-fg'
                  : 'border-transparent text-muted opacity-55 hover:opacity-85'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
              {g.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-full border border-line p-0.5 text-xs">
            {(['52W', '3Y'] as CycleWindow[]).map((w) => (
              <button
                key={w}
                onClick={() => setCycleWin(w)}
                className={`rounded-full px-2.5 py-0.5 ${cycleWin === w ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
              >
                {w}
              </button>
            ))}
          </div>
          {hasPrice && <PriceToggle active={priceCycle} onClick={() => togglePrice('cycle')} />}
        </div>
      </div>

      <p className="-mt-2 text-xs text-muted">
        {isOscCycle
          ? `Rolling ${cycleWin} rank (0–100%) of the multi-participant research oscillator. ≤ 15% Accumulation · ≥ 85% Distribution.`
          : cycleWin === '52W'
          ? `${activeGroup.label} raw net contracts within the last 52 weeks (0% = max short, 100% = max long).`
          : `${activeGroup.label} net % OI within the last 3 years (0% = 3Y low, 100% = 3Y high).`}
      </p>

      {!isOscCycle && cycleWin === '52W' && latest && latest.cot52 !== null && (
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">52W COT Index</div>
            <div className="mt-0.5 text-sm font-semibold num">{latest.cot52.toFixed(1)}%</div>
          </div>
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">Current Net</div>
            <div className="mt-0.5 text-sm font-semibold num">{fmtSigned(latest.net52)}</div>
          </div>
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">52W Low</div>
            <div className="mt-0.5 text-sm font-semibold num text-down">{fmtSigned(latest.low52)}</div>
          </div>
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">52W High</div>
            <div className="mt-0.5 text-sm font-semibold num text-up">{fmtSigned(latest.high52)}</div>
          </div>
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">1Y Spread</div>
            <div className="mt-0.5 text-sm font-semibold num">{fmtInt(spread52)}</div>
          </div>
        </div>
      )}

      <ChartFrame
        title={`Positioning Cycle · ${cycleName}`}
        heightClass="h-64 sm:h-72"
        expanded={expanded === 'cycle'}
        onToggleExpand={() => setExpanded((e) => (e === 'cycle' ? null : 'cycle'))}
        isZoomed={zoom !== null}
        onZoom={handleZoom}
        onPan={handlePan}
        onResetZoom={resetZoom}
        hasPriceAxis={priceCycle}
        priceScaled={priceScale.cycle !== 1}
        onScalePrice={(dy) => scalePrice('cycle', dy)}
        onResetPriceScale={() => resetPriceScale('cycle')}
      >
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceCycle ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceArea yAxisId="left" y1={85} y2={100} fill="#ef4444" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={0} y2={15} fill="#10b981" fillOpacity={0.09} />
            <ReferenceLine yAxisId="left" y={50} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.5} />
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis
              yAxisId="left"
              domain={[0, 100]}
              ticks={[0, 15, 50, 85, 100]}
              tickFormatter={(v) => `${v}%`}
              interval={0}
              width={48}
              {...axis}
            />
            {priceCycle && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={priceDomainFor('cycle')}
                allowDataOverflow
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload as MergedPoint;
                if (pt.cycleVal === null && pt.price === null) return null;
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {pt.cycleVal !== null && (
                      <div className="font-semibold num" style={{ color: cycleStroke }}>
                        {cycleName}: {pt.cycleVal.toFixed(1)}%
                      </div>
                    )}
                    {priceCycle && pt.price !== null && (
                      <div className="font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                    )}
                    {!isOscCycle && cycleWin === '52W' && pt.cot52 !== null && (
                      <div className="mt-1 space-y-0.5 num text-muted">
                        <div>Net: {fmtSigned(pt.net52)}</div>
                        <div>
                          52W: {fmtSigned(pt.low52)} to {fmtSigned(pt.high52)}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Line
              yAxisId="left"
              dataKey="cycleVal"
              name={cycleName}
              stroke={cycleStroke}
              strokeWidth={isOscCycle ? 2.5 : 2}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            {priceCycle && (
              <Line
                yAxisId="right"
                dataKey="price"
                name="Price"
                stroke="rgb(var(--fg))"
                strokeOpacity={0.8}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>

      {/* GRAPH 2: Composite COT Oscillator (−100 to +100, bold blue/cyan) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Composite COT Oscillator</h2>
          {currentOscPhase && (
            <span
              className="rounded px-2 py-0.5 text-xs font-medium"
              style={{ background: `${currentOscPhase.color}22`, color: currentOscPhase.color }}
            >
              {currentOscPhase.label}
            </span>
          )}
          {latest?.osc !== null && latest?.osc !== undefined && (
            <span className="text-xs font-semibold num text-fg">
              {fmtSigned(latest.osc, 1)}
              {latest.oscDelta4 !== null && (
                <span className="ml-1.5 font-normal text-muted">Δ4W {fmtSigned(latest.oscDelta4, 1)}</span>
              )}
            </span>
          )}
        </div>
        {hasPrice && <PriceToggle active={priceOsc} onClick={() => togglePrice('osc')} />}
      </div>

      <p className="-mt-2 text-xs text-muted">
        Research composite (−100 to +100): {weightSummary}. ≤ −50 Accumulation · ≥ +50 Distribution.
      </p>

      <ChartFrame
        title="Composite COT Oscillator"
        heightClass="h-64 sm:h-72"
        expanded={expanded === 'osc'}
        onToggleExpand={() => setExpanded((e) => (e === 'osc' ? null : 'osc'))}
        isZoomed={zoom !== null}
        onZoom={handleZoom}
        onPan={handlePan}
        onResetZoom={resetZoom}
        hasPriceAxis={priceOsc}
        priceScaled={priceScale.osc !== 1}
        onScalePrice={(dy) => scalePrice('osc', dy)}
        onResetPriceScale={() => resetPriceScale('osc')}
      >
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceOsc ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceArea yAxisId="left" y1={50} y2={100} fill="#ef4444" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={-100} y2={-50} fill="#10b981" fillOpacity={0.09} />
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
            {priceOsc && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={priceDomainFor('osc')}
                allowDataOverflow
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload as MergedPoint;
                if (pt.osc === null && pt.price === null) return null;
                const meta = pt.oscPhase ? OSC_PHASE_META[pt.oscPhase] : null;
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {meta && (
                      <div className="mb-1 font-semibold" style={{ color: meta.color }}>
                        {meta.label}
                      </div>
                    )}
                    {pt.osc !== null && (
                      <div className="font-semibold num" style={{ color: '#38bdf8' }}>
                        Composite: {fmtSigned(pt.osc, 1)}
                        {pt.oscDelta4 !== null && (
                          <span className="ml-1.5 font-normal text-muted">Δ4W {fmtSigned(pt.oscDelta4, 1)}</span>
                        )}
                      </div>
                    )}
                    {priceOsc && pt.price !== null && (
                      <div className="font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                    )}
                    <div className="mt-1 space-y-0.5 num text-muted">
                      {Array.from(new Map(compositeMeta.map((w) => [w.key, w])).values()).map((w) => {
                        const v = pt[w.key];
                        if (typeof v !== 'number') return null;
                        return (
                          <div key={w.key}>
                            {w.label}: {fmtSigned(v, 1)}% OI
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }}
            />
            <Line
              yAxisId="left"
              dataKey="osc"
              name="Composite Oscillator"
              stroke="#38bdf8"
              strokeWidth={2.75}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            {priceOsc && (
              <Line
                yAxisId="right"
                dataKey="price"
                name="Price"
                stroke="rgb(var(--fg))"
                strokeOpacity={0.8}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>
    </section>
  );
}
