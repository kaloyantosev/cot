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
  price: number | null;
} & Record<string, number | string | null>;

type MergedPoint = ChartPoint & Extreme52Point;
type RangeKey = '3M' | '6M' | '1Y' | '3Y' | '5Y' | 'All' | 'Custom';
type ChartKey = 'net' | 'cot52' | 'cot3y';
type ZoneKind = 'bull-div' | 'bear-div' | 'flush' | 'crowded-long';

const ZONE_META: Record<ZoneKind, { label: string; color: string; opacity: number }> = {
  'bull-div': { label: 'Bullish divergence', color: '#10b981', opacity: 0.16 },
  flush: { label: 'Flush / Crowded short', color: '#22c55e', opacity: 0.11 },
  'crowded-long': { label: 'Crowded long', color: '#f59e0b', opacity: 0.11 },
  'bear-div': { label: 'Bearish divergence', color: '#ef4444', opacity: 0.16 },
};

function buildZones(
  rows: MergedPoint[],
  classify: (p: MergedPoint) => ZoneKind | null
): { x1: string; x2: string; kind: ZoneKind }[] {
  const zones: { x1: string; x2: string; kind: ZoneKind }[] = [];
  let cur: { startIdx: number; endIdx: number; kind: ZoneKind } | null = null;

  const flushCur = () => {
    if (!cur) return;
    const x1 = rows[cur.startIdx].d;
    // Expand 1-week extremes by 1 neighbor so Recharts renders a visible box.
    const endIdx =
      cur.startIdx === cur.endIdx
        ? cur.endIdx + 1 < rows.length
          ? cur.endIdx + 1
          : cur.endIdx
        : cur.endIdx;
    const startIdx =
      cur.startIdx === endIdx && cur.startIdx > 0 ? cur.startIdx - 1 : cur.startIdx;
    zones.push({ x1: rows[startIdx].d, x2: rows[endIdx].d, kind: cur.kind });
    cur = null;
  };

  for (let i = 0; i < rows.length; i++) {
    const k = classify(rows[i]);
    if (k && cur && cur.kind === k) {
      cur.endIdx = i;
    } else {
      flushCur();
      if (k) cur = { startIdx: i, endIdx: i, kind: k };
    }
  }
  flushCur();
  return zones;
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
const tooltipStyle = {
  contentStyle: {
    background: 'rgb(var(--surface))',
    border: '1px solid rgb(var(--line))',
    borderRadius: 8,
    fontSize: 12,
  },
  labelStyle: { color: 'rgb(var(--muted))', marginBottom: 4 },
};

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
      title="Highlight COT action zones (flush, crowded long, bullish/bearish divergence)"
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
        active ? 'border-line text-fg' : 'border-transparent text-muted opacity-50 hover:opacity-80'
      }`}
    >
      <span className="inline-block h-2.5 w-2.5 rounded-sm bg-up/40 ring-1 ring-up/60" />
      Zones
    </button>
  );
}

function ZoneLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
      {(Object.keys(ZONE_META) as ZoneKind[]).map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{ background: ZONE_META[k].color, opacity: 0.45 }}
          />
          {ZONE_META[k].label}
        </span>
      ))}
    </div>
  );
}

/**
 * Wraps any chart with two-finger pinch-to-zoom, trackpad/Ctrl+wheel zoom,
 * drag-to-pan when zoomed, +/-/Reset buttons, and fullscreen Expand mode.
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

  // Intercept trackpad pinch (Ctrl/Meta + wheel) without hijacking normal page scroll.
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
  groups,
  specLabel,
  hedgerLabel,
}: {
  points: ChartPoint[];
  extremes52ByGroup: Record<string, Extreme52Point[]>;
  default52WKey: string;
  groups: Group[];
  specLabel: string;
  hedgerLabel: string;
}) {
  const minDate = points[0]?.d ?? '';
  const maxDate = points[points.length - 1]?.d ?? '';
  const defaultFrom = points[Math.max(0, points.length - 156)]?.d ?? minDate;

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
  const active52Series = extremes52ByGroup[active52Group.key] ?? [];

  const mergedPoints = useMemo<MergedPoint[]>(
    () =>
      points.map((p, i) => ({
        ...p,
        ...(active52Series[i] ?? { cot52: null, net52: 0, low52: 0, high52: 0 }),
      })),
    [points, active52Series]
  );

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

  const zonesNet = useMemo(
    () =>
      showZones.net
        ? buildZones(data, (p) => {
            if (p.spec !== null && p.hedger !== null && p.spec <= 20 && p.hedger >= 80) return 'bull-div';
            if (p.spec !== null && p.hedger !== null && p.spec >= 80 && p.hedger <= 20) return 'bear-div';
            if ((p.cot52 !== null && p.cot52 <= 10) || (p.spec !== null && p.spec <= 10)) return 'flush';
            if ((p.cot52 !== null && p.cot52 >= 90) || (p.spec !== null && p.spec >= 90)) return 'crowded-long';
            return null;
          })
        : [],
    [data, showZones.net]
  );

  const zonesCot52 = useMemo(
    () =>
      showZones.cot52
        ? buildZones(data, (p) => {
            if (p.cot52 === null) return null;
            if (p.cot52 <= 10 && p.hedger !== null && p.hedger >= 75) return 'bull-div';
            if (p.cot52 >= 90 && p.hedger !== null && p.hedger <= 25) return 'bear-div';
            if (p.cot52 <= 10) return 'flush';
            if (p.cot52 >= 90) return 'crowded-long';
            return null;
          })
        : [],
    [data, showZones.cot52]
  );

  const zonesCot3y = useMemo(
    () =>
      showZones.cot3y
        ? buildZones(data, (p) => {
            if (p.spec === null) return null;
            if (p.hedger !== null && p.spec <= 20 && p.hedger >= 80) return 'bull-div';
            if (p.hedger !== null && p.spec >= 80 && p.hedger <= 20) return 'bear-div';
            if (p.spec <= 10) return 'flush';
            if (p.spec >= 90) return 'crowded-long';
            return null;
          })
        : [],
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

      {showZones.net && <ZoneLegend />}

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
            {zonesNet.map((z, idx) => (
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
              {...tooltipStyle}
              formatter={(v: number, name: string) =>
                name === 'Price' ? fmtPrice(v) : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`
              }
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
      {showZones.cot52 && <ZoneLegend />}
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
            {zonesCot3y.map((z, idx) => (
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
            <ReferenceLine yAxisId="left" y={50} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.5} />
            {zonesCot52.map((z, idx) => (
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
      {showZones.cot3y && <ZoneLegend />}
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
            {zonesCot3y.map((z, idx) => (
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
              {...tooltipStyle}
              formatter={(v: number, name: string) => (name === 'Price' ? fmtPrice(v) : Math.round(v))}
            />
            <Line
              yAxisId="left"
              dataKey="spec"
              name={specLabel}
              stroke="#f59e0b"
              strokeWidth={2}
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
