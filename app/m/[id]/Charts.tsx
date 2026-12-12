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
  spec: number | null;
  hedger: number | null;
  asset3y: number | null;
  price: number | null;
} & Record<string, number | string | null>;

type ZoneKind = 'bull-div' | 'flush' | 'crowded-short' | 'crowded-long' | 'bear-div';
type MergedPoint = ChartPoint &
  Extreme52Point & {
    zoneNet: ZoneKind | null;
    zoneCot52: ZoneKind | null;
    zoneCot3y: ZoneKind | null;
  };
type RangeKey = '3M' | '6M' | '1Y' | '3Y' | '5Y' | 'All' | 'Custom';
type ChartKey = 'net' | 'cot52' | 'cot3y';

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

/**
 * Classifies one week's directional positioning index (0–100, where 0 = max bearish
 * and 100 = max bullish for directional traders; inverted for commercial hedgers).
 * Divergence compares the directional crowd against the opposite hedger group on the
 * same lookback window, disabled on Rates where Leveraged Funds mirror the basis trade.
 */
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
    // Commercials/dealers are contrarian: high index = bullish accumulation, low = bearish distribution.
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

/** Merges consecutive weeks with the same zone into non-overlapping Recharts ReferenceArea spans. */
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
    // A 1-week zone has zero width on a categorical X-axis; widen into a neutral neighbor if available.
    if (s === e) {
      if (e + 1 < rows.length && pick(rows[e + 1]) === null) {
        e = e + 1;
      } else if (s - 1 >= 0 && pick(rows[s - 1]) === null) {
        s = s - 1;
      } else if (e + 1 < rows.length) {
        e = e + 1;
      } else if (s - 1 >= 0) {
        s = s - 1;
      }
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

function PriceToggle({ active, onClick, label = 'Price' }: { active: boolean; onClick: () => void; label?: string }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
        active ? 'border-line text-fg' : 'border-transparent text-muted opacity-45 hover:opacity-75'
      }`}
    >
      <span className="h-0.5 w-3 bg-fg" />
      {label}
    </button>
  );
}

function ZonesToggle({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title="Highlight COT action zones (flush, crowded short/long, bullish/bearish divergence)"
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

/**
 * Wraps any chart with two-finger pinch-to-zoom, trackpad/Ctrl+wheel zoom,
 * drag-to-pan when zoomed, vertical drag scaling on the right Price Y-axis,
 * +/-/Reset buttons, and fullscreen Expand mode.
 */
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
      const factor = e.deltaY < 0 ? 0.82 : 1.22;
      onZoom(factor, ratio);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [onZoom]);

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchDist.current = Math.hypot(dx, dy);
    } else if (e.touches.length === 1 && isZoomed) {
      dragX.current = e.touches[0].clientX;
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const el = boxRef.current;
    if (!el) return;
    if (e.touches.length === 2 && pinchDist.current !== null) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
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

  const controls = (
    <div className="flex items-center gap-1 text-xs">
      <button
        type="button"
        onClick={() => onZoom(0.75, 0.5)}
        title="Zoom in (or pinch)"
        className="rounded border border-line bg-bg/80 px-1.5 py-0.5 text-muted hover:text-fg"
      >
        +
      </button>
      <button
        type="button"
        onClick={() => onZoom(1.33, 0.5)}
        title="Zoom out (or pinch)"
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
        title={expanded ? 'Close enlarged view (Esc)' : 'Enlarge chart'}
        className="rounded border border-line bg-bg/80 px-2 py-0.5 text-muted hover:text-fg"
      >
        {expanded ? 'Close' : '⤢'}
      </button>
    </div>
  );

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
        {controls}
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
  default52WKey,
  specKey,
  hedgerKey,
  sector,
  groups,
  specLabel,
  hedgerLabel,
}: {
  points: ChartPoint[];
  extremes52ByGroup: Record<string, Extreme52Point[]>;
  default52WKey: string;
  specKey: string;
  hedgerKey: string;
  sector: string;
  groups: Group[];
  specLabel: string;
  hedgerLabel: string;
}) {
  const minDate = points[0]?.d ?? '';
  const maxDate = points[points.length - 1]?.d ?? '';
  const defaultFrom = points[Math.max(0, points.length - 156)]?.d ?? minDate;

  const isRates = sector === 'Rates';
  const [range, setRange] = useState<RangeKey>('3Y');
  const [customFrom, setCustomFrom] = useState(defaultFrom);
  const [customTo, setCustomTo] = useState(maxDate);
  const [group52, setGroup52] = useState(default52WKey);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [expanded, setExpanded] = useState<ChartKey | null>(null);
  const [showPrice, setShowPrice] = useState<Record<ChartKey, boolean>>({
    net: true,
    cot52: true,
    cot3y: true,
  });
  const [showZones, setShowZones] = useState<Record<ChartKey, boolean>>({
    net: false,
    cot52: false,
    cot3y: false,
  });
  const [priceScale, setPriceScale] = useState<Record<ChartKey, number>>({
    net: 1,
    cot52: 1,
    cot3y: 1,
  });
  const [on, setOn] = useState<Set<string>>(
    () => new Set(groups.filter((g) => g.role !== 'other' || g.key === 'asset').map((g) => g.key))
  );

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const active52Group = groups.find((g) => g.key === group52) ?? groups[0];
  const active52IsHedger = HEDGER_KEYS.has(active52Group.key);
  const active52Series = extremes52ByGroup[active52Group.key] ?? [];
  const hedger52Series = extremes52ByGroup[hedgerKey] ?? [];
  const spec52Series = extremes52ByGroup[specKey] ?? [];
  const asset52Series = extremes52ByGroup.asset ?? [];

  // Compute per-week action zones across the full history BEFORE slicing so 4-week flush
  // detection stays accurate even at the left edge of 3M / 6M / Custom views.
  const mergedPoints = useMemo<MergedPoint[]>(() => {
    const primary3y = (p: ChartPoint) => (isRates && p.asset3y !== null ? p.asset3y : p.spec);

    return points.map((p, i) => {
      const ex = active52Series[i] ?? { cot52: null, net52: 0, low52: 0, high52: 0 };
      const prev4Point = i >= 4 ? points[i - 4] : null;
      const prev4Ex = i >= 4 ? active52Series[i - 4] : null;

      // Chart 1 (Net % OI) & Chart 3 (3Y COT Index): pure 3Y % OI signals.
      // On Rates, use Asset Managers (real-money directional) instead of basis-trade Leveraged Funds.
      const p3 = primary3y(p);
      const p3Prev4 = prev4Point ? primary3y(prev4Point) : null;
      const z3y = classifyRegime({
        val: p3,
        prev4: p3Prev4,
        counterpart: p.hedger,
        isHedger: false,
        allowDivergence: !isRates,
        flushDrop: 30,
      });

      // Chart 2 (52W COT Index): pure 52W signals for the selected group, using same-timeframe
      // 52W counterpart (and inverting contrarian polarity when a hedger/commercial group is selected).
      const counterpart52 = active52IsHedger
        ? (isRates ? asset52Series[i]?.cot52 : spec52Series[i]?.cot52) ?? null
        : hedger52Series[i]?.cot52 ?? null;
      // On Rates, Leveraged Funds mirror the basis trade rather than directional sentiment, so skip
      // spec-vs-dealer divergence; on all other sectors (and for real money vs dealers on Equities), allow it.
      const allow52Div = !isRates && (active52Group.key === specKey || active52Group.key === 'asset' || active52IsHedger);
      const z52 = classifyRegime({
        val: ex.cot52,
        prev4: prev4Ex?.cot52 ?? null,
        counterpart: counterpart52,
        isHedger: active52IsHedger,
        allowDivergence: allow52Div,
        flushDrop: 35,
      });

      return {
        ...p,
        ...ex,
        zoneNet: z3y,
        zoneCot52: z52,
        zoneCot3y: z3y,
      };
    });
  }, [points, active52Series, hedger52Series, spec52Series, asset52Series, active52Group.key, active52IsHedger, isRates, specKey]);

  const hasPrice = useMemo(() => points.some((p) => p.price !== null), [points]);
  const allPriceOn = showPrice.net && showPrice.cot52 && showPrice.cot3y;
  const priceNet = hasPrice && showPrice.net;
  const priceCot52 = hasPrice && showPrice.cot52;
  const priceCot3y = hasPrice && showPrice.cot3y;

  const togglePrice = (k: ChartKey) => setShowPrice((s) => ({ ...s, [k]: !s[k] }));
  const toggleZones = (k: ChartKey) => setShowZones((s) => ({ ...s, [k]: !s[k] }));
  const toggleAllPrices = () => {
    const next = !allPriceOn;
    setShowPrice({ net: next, cot52: next, cot3y: next });
  };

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
    setPriceScale((s) => ({
      ...s,
      [k]: Math.min(10, Math.max(0.2, s[k] * Math.exp(dy * 0.008))),
    }));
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

  // Strictly separate zone arrays — each chart ONLY computes & renders its own.
  const zonesNet = useMemo(
    () => (showZones.net ? buildZones(data, (p) => p.zoneNet) : []),
    [data, showZones.net]
  );
  const zonesCot52 = useMemo(
    () => (showZones.cot52 ? buildZones(data, (p) => p.zoneCot52) : []),
    [data, showZones.cot52]
  );
  const zonesCot3y = useMemo(
    () => (showZones.cot3y ? buildZones(data, (p) => p.zoneCot3y) : []),
    [data, showZones.cot3y]
  );

  const latest = mergedPoints[mergedPoints.length - 1];
  const spread52 = latest ? latest.high52 - latest.low52 : 0;

  const toggle = (k: string) =>
    setOn((s) => {
      const n = new Set(s);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });

  const ratesZoneNote = isRates ? 'Rates zones track Asset Managers (basis-trade adjusted)' : undefined;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Net positioning, % of open interest</h2>
          {hasPrice && <PriceToggle active={priceNet} onClick={() => togglePrice('net')} />}
          <ZonesToggle active={showZones.net} onClick={() => toggleZones('net')} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasPrice && (
            <PriceToggle
              active={allPriceOn}
              onClick={toggleAllPrices}
              label={allPriceOn ? 'All prices: On' : 'All prices: Off'}
            />
          )}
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

      <div className="flex flex-wrap gap-1.5">
        {groups.map((g) => (
          <button
            key={g.key}
            onClick={() => toggle(g.key)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
              on.has(g.key) ? 'border-line' : 'border-transparent opacity-40'
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
            {g.label}
          </button>
        ))}
      </div>

      {showZones.net && <ZoneLegend note={ratesZoneNote} />}

      <ChartFrame
        title="Net positioning, % of open interest"
        heightClass="h-72 sm:h-80"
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
                  strokeWidth={g.role === 'other' ? 1.25 : 2}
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
                strokeOpacity={0.75}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <h2 className="font-semibold">Rolling extremes · 52-week COT Index</h2>
        <div className="flex items-center gap-2">
          {hasPrice && <PriceToggle active={priceCot52} onClick={() => togglePrice('cot52')} />}
          <ZonesToggle active={showZones.cot52} onClick={() => toggleZones('cot52')} />
        </div>
      </div>
      <p className="-mt-2 text-sm text-muted">
        Where {active52Group.label} net contracts (Long − Short) sit within the trailing 52-week high–low range. 0% =
        52W max short; 100% = 52W max long.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {groups.map((g) => (
          <button
            key={g.key}
            onClick={() => setGroup52(g.key)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
              group52 === g.key ? 'border-line bg-surface text-fg' : 'border-transparent text-muted opacity-55 hover:opacity-85'
            }`}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: g.color }} />
            {g.label}
            {g.key === default52WKey && <span className="text-[10px] text-muted">default</span>}
          </button>
        ))}
      </div>
      {latest && latest.cot52 !== null && (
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
            <div className="text-muted">52W Low (Max Short)</div>
            <div className="mt-0.5 text-sm font-semibold num text-down">{fmtSigned(latest.low52)}</div>
          </div>
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">52W High (Max Long)</div>
            <div className="mt-0.5 text-sm font-semibold num text-up">{fmtSigned(latest.high52)}</div>
          </div>
          <div className="rounded-lg border border-line bg-surface px-3 py-2">
            <div className="text-muted">1Y Spread</div>
            <div className="mt-0.5 text-sm font-semibold num">{fmtInt(spread52)}</div>
          </div>
        </div>
      )}
      {showZones.cot52 && (
        <ZoneLegend
          isHedger={active52IsHedger}
          note={isRates && active52Group.key === 'lev' ? 'Caution: Leveraged Funds reflect basis trade on Rates' : undefined}
        />
      )}
      <ChartFrame
        title={`Rolling extremes · 52-week COT Index (${active52Group.label})`}
        heightClass="h-60"
        expanded={expanded === 'cot52'}
        onToggleExpand={() => setExpanded((e) => (e === 'cot52' ? null : 'cot52'))}
        isZoomed={zoom !== null}
        onZoom={handleZoom}
        onPan={handlePan}
        onResetZoom={resetZoom}
        hasPriceAxis={priceCot52}
        priceScaled={priceScale.cot52 !== 1}
        onScalePrice={(dy) => scalePrice('cot52', dy)}
        onResetPriceScale={() => resetPriceScale('cot52')}
      >
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceCot52 ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceArea yAxisId="left" y1={90} y2={100} fill="rgb(var(--up))" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={0} y2={10} fill="rgb(var(--down))" fillOpacity={0.08} />
            <ReferenceLine yAxisId="left" y={50} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.5} />
            {showZones.cot52 &&
              zonesCot52.map((z, idx) => (
                <ReferenceArea
                  key={`z52-${idx}`}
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
            {priceCot52 && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={priceDomainFor('cot52')}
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
                if (pt.cot52 === null && pt.price === null) return null;
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {showZones.cot52 && pt.zoneCot52 && (
                      <div className="mb-1 font-semibold" style={{ color: ZONE_META[pt.zoneCot52].color }}>
                        {active52IsHedger ? ZONE_META[pt.zoneCot52].hedgerLabel : ZONE_META[pt.zoneCot52].label}
                      </div>
                    )}
                    {pt.cot52 !== null && (
                      <div className="font-semibold num" style={{ color: active52Group.color }}>
                        {active52Group.label} 52W: {pt.cot52.toFixed(1)}%
                      </div>
                    )}
                    {priceCot52 && pt.price !== null && (
                      <div className="font-semibold num text-fg">Price: {fmtPrice(pt.price)}</div>
                    )}
                    {pt.cot52 !== null && (
                      <div className="mt-1 space-y-0.5 num text-muted">
                        <div>Net: {fmtSigned(pt.net52)}</div>
                        <div>52W High: {fmtSigned(pt.high52)}</div>
                        <div>52W Low: {fmtSigned(pt.low52)}</div>
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Line
              yAxisId="left"
              dataKey="cot52"
              name={`${active52Group.label} 52W COT Index`}
              stroke={active52Group.color}
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            {priceCot52 && (
              <Line
                yAxisId="right"
                dataKey="price"
                name="Price"
                stroke="rgb(var(--fg))"
                strokeOpacity={0.75}
                strokeWidth={1.5}
                dot={false}
                isAnimationActive={false}
                connectNulls
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </ChartFrame>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <h2 className="font-semibold">COT Index, rolling 3-year range</h2>
        <div className="flex items-center gap-2">
          {hasPrice && <PriceToggle active={priceCot3y} onClick={() => togglePrice('cot3y')} />}
          <ZonesToggle active={showZones.cot3y} onClick={() => toggleZones('cot3y')} />
        </div>
      </div>
      <p className="-mt-2 text-sm text-muted">
        Where each week&apos;s net % OI sat within the prior 156 weeks. Shaded bands mark the 0–10 and 90–100 extremes.
      </p>
      {showZones.cot3y && <ZoneLegend note={ratesZoneNote} />}
      <ChartFrame
        title="COT Index, rolling 3-year range"
        heightClass="h-60"
        expanded={expanded === 'cot3y'}
        onToggleExpand={() => setExpanded((e) => (e === 'cot3y' ? null : 'cot3y'))}
        isZoomed={zoom !== null}
        onZoom={handleZoom}
        onPan={handlePan}
        onResetZoom={resetZoom}
        hasPriceAxis={priceCot3y}
        priceScaled={priceScale.cot3y !== 1}
        onScalePrice={(dy) => scalePrice('cot3y', dy)}
        onResetPriceScale={() => resetPriceScale('cot3y')}
      >
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceCot3y ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceArea yAxisId="left" y1={90} y2={100} fill="rgb(var(--up))" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={0} y2={10} fill="rgb(var(--down))" fillOpacity={0.08} />
            {showZones.cot3y &&
              zonesCot3y.map((z, idx) => (
                <ReferenceArea
                  key={`z3y-${idx}`}
                  yAxisId="left"
                  x1={z.x1}
                  x2={z.x2}
                  fill={ZONE_META[z.kind].color}
                  fillOpacity={ZONE_META[z.kind].opacity}
                  ifOverflow="extendDomain"
                />
              ))}
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis yAxisId="left" domain={[0, 100]} ticks={[0, 10, 50, 90, 100]} interval={0} width={48} {...axis} />
            {priceCot3y && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={priceDomainFor('cot3y')}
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
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {showZones.cot3y && pt.zoneCot3y && (
                      <div className="mb-1 font-semibold" style={{ color: ZONE_META[pt.zoneCot3y].color }}>
                        {ZONE_META[pt.zoneCot3y].label}
                      </div>
                    )}
                    <div className="space-y-0.5 num">
                      {payload.map((entry) => {
                        if (typeof entry.value !== 'number') return null;
                        const isP = entry.name === 'Price';
                        return (
                          <div key={String(entry.dataKey)} style={{ color: isP ? 'rgb(var(--fg))' : entry.color }}>
                            {entry.name}: {isP ? fmtPrice(entry.value) : Math.round(entry.value)}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }}
            />
            {isRates && (
              <Line
                yAxisId="left"
                dataKey="asset3y"
                name="Asset Managers"
                stroke="#3b82f6"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
                connectNulls={false}
              />
            )}
            <Line
              yAxisId="left"
              dataKey="spec"
              name={specLabel}
              stroke="#f59e0b"
              strokeWidth={isRates ? 1.25 : 2}
              strokeOpacity={isRates ? 0.55 : 1}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            <Line
              yAxisId="left"
              dataKey="hedger"
              name={hedgerLabel}
              stroke="#a855f7"
              strokeWidth={1.25}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            {priceCot3y && (
              <Line
                yAxisId="right"
                dataKey="price"
                name="Price"
                stroke="rgb(var(--fg))"
                strokeOpacity={0.75}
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
