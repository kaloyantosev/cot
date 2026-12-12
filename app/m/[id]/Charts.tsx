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
import type { Group } from '@/lib/cot';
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
} & Record<string, number | string | null>;

type ZoneKind = 'bull-div' | 'flush' | 'crowded-short' | 'crowded-long' | 'bear-div';
type CycleWindow = '52W' | '3Y';
type RangeKey = '3M' | '6M' | '1Y' | '3Y' | '5Y' | 'All' | 'Custom';
type ChartKey = 'cycle' | 'net';

type MergedPoint = ChartPoint &
  Extreme52Point & {
    cycleVal: number | null;
    hedgerVal: number | null;
    zoneCycle: ZoneKind | null;
    zoneNet: ZoneKind | null;
  };

const HEDGER_KEYS = new Set(['dealer', 'comm', 'prod', 'swap']);

const ZONE_META: Record<ZoneKind, { label: string; hedgerLabel: string; color: string; opacity: number }> = {
  'bull-div': {
    label: 'Bullish divergence',
    hedgerLabel: 'Bullish divergence (hedgers long vs specs short)',
    color: '#10b981',
    opacity: 0.17,
  },
  flush: {
    label: 'Flush (liquidation)',
    hedgerLabel: 'Flush (hedgers absorbing)',
    color: '#06b6d4',
    opacity: 0.14,
  },
  'crowded-short': {
    label: 'Crowded short',
    hedgerLabel: 'Hedger accumulation (bullish)',
    color: '#22c55e',
    opacity: 0.11,
  },
  'crowded-long': {
    label: 'Crowded long',
    hedgerLabel: 'Hedger distribution (bearish)',
    color: '#f59e0b',
    opacity: 0.11,
  },
  'bear-div': {
    label: 'Bearish divergence',
    hedgerLabel: 'Bearish divergence (hedgers short vs specs long)',
    color: '#ef4444',
    opacity: 0.17,
  },
};

function classifyRegime({
  val,
  prev4,
  counterpart,
  isHedger,
  allowDivergence,
  flushDrop,
}: {
  val: number | null;
  prev4: number | null;
  counterpart: number | null;
  isHedger: boolean;
  allowDivergence: boolean;
  flushDrop: number;
}): ZoneKind | null {
  if (val === null) return null;

  if (isHedger) {
    if (allowDivergence && counterpart !== null) {
      if (val >= 80 && counterpart <= 20) return 'bull-div';
      if (val <= 20 && counterpart >= 80) return 'bear-div';
    }
    if (prev4 !== null && val >= 70 && val - prev4 >= flushDrop) return 'flush';
    if (val >= 90) return 'crowded-short';
    if (val <= 10) return 'crowded-long';
    return null;
  }

  if (allowDivergence && counterpart !== null) {
    if (val <= 20 && counterpart >= 80) return 'bull-div';
    if (val >= 80 && counterpart <= 20) return 'bear-div';
  }
  if (prev4 !== null && val <= 30 && prev4 - val >= flushDrop) return 'flush';
  if (val <= 10) return 'crowded-short';
  if (val >= 90) return 'crowded-long';
  return null;
}

function buildZones(
  rows: MergedPoint[],
  pick: (p: MergedPoint) => ZoneKind | null
): { x1: string; x2: string; kind: ZoneKind }[] {
  const runs: { startIdx: number; endIdx: number; kind: ZoneKind }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const k = pick(rows[i]);
    const prev = runs[runs.length - 1];
    if (k && prev && prev.kind === k && prev.endIdx === i - 1) {
      prev.endIdx = i;
    } else if (k) {
      runs.push({ startIdx: i, endIdx: i, kind: k });
    }
  }

  return runs.map((run) => {
    let s = run.startIdx;
    let e = run.endIdx;
    if (s === e) {
      if (e + 1 < rows.length && pick(rows[e + 1]) === null) e = e + 1;
      else if (s - 1 >= 0 && pick(rows[s - 1]) === null) s = s - 1;
      else if (e + 1 < rows.length) e = e + 1;
      else if (s - 1 >= 0) s = s - 1;
    }
    return { x1: rows[s].d, x2: rows[e].d, kind: run.kind };
  });
}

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

function ZonesToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="Highlight COT action zones (flush, crowded short/long, divergence)"
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
        active ? 'border-line text-fg' : 'border-transparent text-muted opacity-50 hover:opacity-80'
      }`}
    >
      <span className="inline-block h-2.5 w-2.5 rounded-sm bg-up/40 ring-1 ring-up/60" />
      Zones
    </button>
  );
}

function ZoneLegend({ isHedger = false, note }: { isHedger?: boolean; note?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      {(Object.keys(ZONE_META) as ZoneKind[]).map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{ background: ZONE_META[k].color, opacity: 0.5 }}
          />
          {isHedger ? ZONE_META[k].hedgerLabel : ZONE_META[k].label}
        </span>
      ))}
      {note && <span className="text-muted/80">· {note}</span>}
    </div>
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
  defaultGroupKey,
  specKey,
  hedgerKey,
  hedgerLabel,
  sector,
  groups,
}: {
  points: ChartPoint[];
  extremes52ByGroup: Record<string, Extreme52Point[]>;
  index3yByGroup: Record<string, (number | null)[]>;
  defaultGroupKey: string;
  specKey: string;
  hedgerKey: string;
  hedgerLabel: string;
  sector: string;
  groups: Group[];
}) {
  const minDate = points[0]?.d ?? '';
  const maxDate = points[points.length - 1]?.d ?? '';
  const defaultFrom = points[Math.max(0, points.length - 156)]?.d ?? minDate;

  const isRates = sector === 'Rates';
  const [range, setRange] = useState<RangeKey>('3Y');
  const [customFrom, setCustomFrom] = useState(defaultFrom);
  const [customTo, setCustomTo] = useState(maxDate);
  const [cycleWin, setCycleWin] = useState<CycleWindow>('52W');
  const [cycleGroupKey, setCycleGroupKey] = useState(defaultGroupKey);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [expanded, setExpanded] = useState<ChartKey | null>(null);
  const [showPrice, setShowPrice] = useState<Record<ChartKey, boolean>>({ cycle: true, net: true });
  const [showZones, setShowZones] = useState<Record<ChartKey, boolean>>({ cycle: false, net: false });
  const [priceScale, setPriceScale] = useState<Record<ChartKey, number>>({ cycle: 1, net: 1 });
  // Start Net Positioning clean with just the 2 main opposing sides (primary crowd + hedgers).
  const [on, setOn] = useState<Set<string>>(() => new Set([defaultGroupKey, hedgerKey]));

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const activeGroup = groups.find((g) => g.key === cycleGroupKey) ?? groups[0];
  const activeIsHedger = HEDGER_KEYS.has(activeGroup.key);
  const showHedgerLine = !activeIsHedger && !isRates;

  const active52 = extremes52ByGroup[activeGroup.key] ?? [];
  const active3y = index3yByGroup[activeGroup.key] ?? [];
  const hedger52 = extremes52ByGroup[hedgerKey] ?? [];
  const hedger3y = index3yByGroup[hedgerKey] ?? [];
  const spec52 = extremes52ByGroup[specKey] ?? [];
  const spec3y = index3yByGroup[specKey] ?? [];
  const primary3y = index3yByGroup[defaultGroupKey] ?? [];

  const mergedPoints = useMemo<MergedPoint[]>(() => {
    const is52 = cycleWin === '52W';
    const allowCycleDiv = !isRates && (activeGroup.key === specKey || activeGroup.key === 'asset' || activeIsHedger);

    return points.map((p, i) => {
      const ex = active52[i] ?? { cot52: null, net52: 0, low52: 0, high52: 0 };
      const cycleVal = is52 ? ex.cot52 : active3y[i] ?? null;
      const prev4Val = i >= 4 ? (is52 ? active52[i - 4]?.cot52 ?? null : active3y[i - 4] ?? null) : null;
      const hedgerVal = is52 ? hedger52[i]?.cot52 ?? null : hedger3y[i] ?? null;
      const counterpart = activeIsHedger
        ? is52
          ? spec52[i]?.cot52 ?? null
          : spec3y[i] ?? null
        : hedgerVal;

      const zoneCycle = classifyRegime({
        val: cycleVal,
        prev4: prev4Val,
        counterpart,
        isHedger: activeIsHedger,
        allowDivergence: allowCycleDiv,
        flushDrop: is52 ? 35 : 30,
      });

      // Net Positioning chart uses structural 3Y cycle of the asset's primary group.
      const netVal = primary3y[i] ?? null;
      const netPrev4 = i >= 4 ? primary3y[i - 4] ?? null : null;
      const zoneNet = classifyRegime({
        val: netVal,
        prev4: netPrev4,
        counterpart: hedger3y[i] ?? null,
        isHedger: false,
        allowDivergence: !isRates,
        flushDrop: 30,
      });

      return { ...p, ...ex, cycleVal, hedgerVal, zoneCycle, zoneNet };
    });
  }, [
    points,
    cycleWin,
    active52,
    active3y,
    hedger52,
    hedger3y,
    spec52,
    spec3y,
    primary3y,
    activeGroup.key,
    activeIsHedger,
    isRates,
    specKey,
  ]);

  const hasPrice = useMemo(() => points.some((p) => p.price !== null), [points]);
  const priceCycle = hasPrice && showPrice.cycle;
  const priceNet = hasPrice && showPrice.net;

  const togglePrice = (k: ChartKey) => setShowPrice((s) => ({ ...s, [k]: !s[k] }));
  const toggleZones = (k: ChartKey) => setShowZones((s) => ({ ...s, [k]: !s[k] }));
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

  // Strictly isolated zone arrays — each chart renders only its own.
  const zonesCycle = useMemo(
    () => (showZones.cycle ? buildZones(data, (p) => p.zoneCycle) : []),
    [data, showZones.cycle]
  );
  const zonesNet = useMemo(
    () => (showZones.net ? buildZones(data, (p) => p.zoneNet) : []),
    [data, showZones.net]
  );

  const latest = mergedPoints[mergedPoints.length - 1];
  const spread52 = latest ? latest.high52 - latest.low52 : 0;
  const currentPhase = latest?.zoneCycle ? ZONE_META[latest.zoneCycle] : null;

  const toggleGroup = (k: string) =>
    setOn((s) => {
      const n = new Set(s);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });

  return (
    <section className="space-y-4">
      {/* Shared timeframe toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Positioning Cycle</h2>
          {currentPhase ? (
            <span
              className="rounded px-2 py-0.5 text-xs font-medium"
              style={{ background: `${currentPhase.color}22`, color: currentPhase.color }}
            >
              {activeIsHedger ? currentPhase.hedgerLabel : currentPhase.label}
            </span>
          ) : (
            <span className="rounded px-2 py-0.5 text-xs text-muted">Mid-cycle (Neutral)</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

      {/* GRAPH 1: Positioning Cycle (52W | 3Y unified) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {groups.map((g) => (
            <button
              key={g.key}
              onClick={() => setCycleGroupKey(g.key)}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
                cycleGroupKey === g.key
                  ? 'border-line bg-surface text-fg'
                  : 'border-transparent text-muted opacity-55 hover:opacity-85'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
              {g.label}
              {g.key === defaultGroupKey && <span className="text-[10px] text-muted">best</span>}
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
          <ZonesToggle active={showZones.cycle} onClick={() => toggleZones('cycle')} />
        </div>
      </div>

      <p className="-mt-2 text-xs text-muted">
        {cycleWin === '52W'
          ? `${activeGroup.label} net contracts within the last 52 weeks (0% = max short, 100% = max long).`
          : `${activeGroup.label} net % OI within the last 3 years (0% = 3Y low, 100% = 3Y high).`}
        {showHedgerLine ? ` Dashed purple = ${hedgerLabel}.` : ''}
      </p>

      {cycleWin === '52W' && latest && latest.cot52 !== null && (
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

      {showZones.cycle && (
        <ZoneLegend
          isHedger={activeIsHedger}
          note={isRates && activeGroup.key === 'lev' ? 'Caution: Leveraged Funds reflect basis trade on Rates' : undefined}
        />
      )}

      <ChartFrame
        title={`Positioning Cycle · ${cycleWin} (${activeGroup.label})`}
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
            <ReferenceArea yAxisId="left" y1={90} y2={100} fill="rgb(var(--up))" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={0} y2={10} fill="rgb(var(--down))" fillOpacity={0.08} />
            <ReferenceLine yAxisId="left" y={50} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.5} />
            {showZones.cycle &&
              zonesCycle.map((z, idx) => (
                <ReferenceArea
                  key={`zc-${idx}`}
                  yAxisId="left"
                  x1={z.x1}
                  x2={z.x2}
                  fill={ZONE_META[z.kind].color}
                  fillOpacity={ZONE_META[z.kind].opacity}
                  ifOverflow="extendDomain"
                />
              ))}
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis
              yAxisId="left"
              domain={[0, 100]}
              ticks={[0, 10, 50, 90, 100]}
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
                    {showZones.cycle && pt.zoneCycle && (
                      <div className="mb-1 font-semibold" style={{ color: ZONE_META[pt.zoneCycle].color }}>
                        {activeIsHedger ? ZONE_META[pt.zoneCycle].hedgerLabel : ZONE_META[pt.zoneCycle].label}
                      </div>
                    )}
                    {pt.cycleVal !== null && (
                      <div className="font-semibold num" style={{ color: activeGroup.color }}>
                        {activeGroup.label} ({cycleWin}): {pt.cycleVal.toFixed(1)}%
                      </div>
                    )}
                    {showHedgerLine && pt.hedgerVal !== null && (
                      <div className="num" style={{ color: '#a855f7' }}>
                        {hedgerLabel}: {pt.hedgerVal.toFixed(1)}%
                      </div>
                    )}
                    {priceCycle && pt.price !== null && (
                      <div className="font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                    )}
                    {cycleWin === '52W' && pt.cot52 !== null && (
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
              name={`${activeGroup.label} ${cycleWin}`}
              stroke={activeGroup.color}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            {showHedgerLine && (
              <Line
                yAxisId="left"
                dataKey="hedgerVal"
                name={hedgerLabel}
                stroke="#a855f7"
                strokeWidth={1.25}
                strokeDasharray="4 3"
                strokeOpacity={0.75}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            )}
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

      {/* GRAPH 2: Net Positioning (% of Open Interest) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
        <h2 className="font-semibold">Net Positioning (% of open interest)</h2>
        <div className="flex items-center gap-2">
          {hasPrice && <PriceToggle active={priceNet} onClick={() => togglePrice('net')} />}
          <ZonesToggle active={showZones.net} onClick={() => toggleZones('net')} />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {groups.map((g) => (
          <button
            key={g.key}
            onClick={() => toggleGroup(g.key)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
              on.has(g.key) ? 'border-line' : 'border-transparent opacity-40'
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
            {g.label}
          </button>
        ))}
      </div>

      {showZones.net && (
        <ZoneLegend note={isRates ? 'Rates zones track Asset Managers (basis-trade adjusted)' : undefined} />
      )}

      <ChartFrame
        title="Net Positioning (% of open interest)"
        heightClass="h-64 sm:h-72"
        expanded={expanded === 'net'}
        onToggleExpand={() => setExpanded((e) => (e === 'net' ? null : 'net'))}
        isZoomed={zoom !== null}
        onZoom={handleZoom}
        onPan={handlePan}
        onResetZoom={resetZoom}
        hasPriceAxis={priceNet}
        priceScaled={priceScale.net !== 1}
        onScalePrice={(dy) => scalePrice('net', dy)}
        onResetPriceScale={() => resetPriceScale('net')}
      >
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceNet ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis yAxisId="left" tickFormatter={(v) => `${v}%`} width={48} {...axis} />
            {priceNet && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={priceDomainFor('net')}
                allowDataOverflow
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <ReferenceLine yAxisId="left" y={0} stroke="rgb(var(--muted))" strokeOpacity={0.6} />
            {showZones.net &&
              zonesNet.map((z, idx) => (
                <ReferenceArea
                  key={`zn-${idx}`}
                  yAxisId="left"
                  x1={z.x1}
                  x2={z.x2}
                  fill={ZONE_META[z.kind].color}
                  fillOpacity={ZONE_META[z.kind].opacity}
                  ifOverflow="extendDomain"
                />
              ))}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload as MergedPoint;
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {showZones.net && pt.zoneNet && (
                      <div className="mb-1 font-semibold" style={{ color: ZONE_META[pt.zoneNet].color }}>
                        {ZONE_META[pt.zoneNet].label}
                      </div>
                    )}
                    <div className="space-y-0.5 num">
                      {payload.map((entry) => {
                        if (typeof entry.value !== 'number') return null;
                        const isP = entry.name === 'Price';
                        return (
                          <div key={String(entry.dataKey)} style={{ color: isP ? 'rgb(var(--fg))' : entry.color }}>
                            {entry.name}: {isP ? fmtPrice(entry.value) : `${entry.value > 0 ? '+' : ''}${entry.value.toFixed(1)}%`}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }}
            />
            {groups
              .filter((g) => on.has(g.key))
              .map((g) => (
                <Line
                  key={g.key}
                  yAxisId="left"
                  dataKey={g.key}
                  name={g.label}
                  stroke={g.color}
                  strokeWidth={g.role === 'other' && g.key !== defaultGroupKey ? 1.25 : 2}
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            {priceNet && (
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
