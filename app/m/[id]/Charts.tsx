'use client';

import { useMemo, useState } from 'react';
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

export type ChartPoint = {
  d: string;
  spec: number | null;
  hedger: number | null;
  cot52: number | null;
  net52: number;
  low52: number;
  high52: number;
  price: number | null;
} & Record<string, number | string | null>;

const RANGES = [
  { label: '1Y', weeks: 52 },
  { label: '3Y', weeks: 156 },
  { label: '5Y', weeks: 260 },
  { label: 'All', weeks: Infinity },
];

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

export default function Charts({
  points,
  groups,
  specLabel,
  hedgerLabel,
}: {
  points: ChartPoint[];
  groups: Group[];
  specLabel: string;
  hedgerLabel: string;
}) {
  const [range, setRange] = useState('3Y');
  const [showPrice, setShowPrice] = useState(true);
  const [on, setOn] = useState<Set<string>>(
    () => new Set(groups.filter((g) => g.role !== 'other' || g.key === 'asset').map((g) => g.key))
  );

  const hasPrice = useMemo(() => points.some((p) => p.price !== null), [points]);
  const priceOn = hasPrice && showPrice;

  const data = useMemo(() => {
    const w = RANGES.find((r) => r.label === range)!.weeks;
    return Number.isFinite(w) ? points.slice(-w) : points;
  }, [points, range]);

  const latest = points[points.length - 1];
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
        <h2 className="font-semibold">Net positioning, % of open interest</h2>
        <div className="flex rounded-lg border border-line p-0.5 text-sm">
          {RANGES.map((r) => (
            <button
              key={r.label}
              onClick={() => setRange(r.label)}
              className={`rounded-md px-3 py-1 ${range === r.label ? 'bg-fg text-bg' : 'text-muted hover:text-fg'}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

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
        {hasPrice && (
          <button
            onClick={() => setShowPrice((v) => !v)}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-opacity ${
              showPrice ? 'border-line' : 'border-transparent opacity-40'
            }`}
          >
            <span className="h-0.5 w-3 bg-fg" />
            Price (all charts)
          </button>
        )}
      </div>

      <div className="h-72 rounded-lg border border-line bg-surface p-3 sm:h-80">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceOn ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis yAxisId="left" tickFormatter={(v) => `${v}%`} width={48} {...axis} />
            {priceOn && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={['auto', 'auto']}
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <ReferenceLine yAxisId="left" y={0} stroke="rgb(var(--muted))" strokeOpacity={0.6} />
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
            {priceOn && (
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
      </div>

      <h2 className="pt-2 font-semibold">Rolling extremes · 52-week COT Index</h2>
      <p className="-mt-2 text-sm text-muted">
        Where {specLabel} net contracts (Long − Short) sit within the trailing 52-week high–low range. 0% = 52W max
        short; 100% = 52W max long.
      </p>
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
      <div className="h-56 rounded-lg border border-line bg-surface p-3">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceOn ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceArea yAxisId="left" y1={90} y2={100} fill="rgb(var(--up))" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={0} y2={10} fill="rgb(var(--down))" fillOpacity={0.08} />
            <ReferenceLine yAxisId="left" y={50} stroke="rgb(var(--muted))" strokeDasharray="3 3" strokeOpacity={0.5} />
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
            {priceOn && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={['auto', 'auto']}
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload as ChartPoint;
                if (pt.cot52 === null && pt.price === null) return null;
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-sm">
                    <div className="mb-1 text-muted">{label}</div>
                    {pt.cot52 !== null && (
                      <div className="font-semibold num" style={{ color: '#f59e0b' }}>
                        52W COT Index: {pt.cot52.toFixed(1)}%
                      </div>
                    )}
                    {priceOn && pt.price !== null && (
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
              name={`${specLabel} 52W COT Index`}
              stroke="#f59e0b"
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
              connectNulls={false}
            />
            {priceOn && (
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
      </div>

      <h2 className="pt-2 font-semibold">COT Index, rolling 3-year range</h2>
      <p className="-mt-2 text-sm text-muted">
        Where each week&apos;s net % OI sat within the prior 156 weeks. Shaded bands mark the 0–10 and 90–100 extremes.
      </p>
      <div className="h-56 rounded-lg border border-line bg-surface p-3">
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: priceOn ? 4 : 8, bottom: 0, left: -8 }}>
            {grid}
            <ReferenceArea yAxisId="left" y1={90} y2={100} fill="rgb(var(--up))" fillOpacity={0.08} />
            <ReferenceArea yAxisId="left" y1={0} y2={10} fill="rgb(var(--down))" fillOpacity={0.08} />
            <XAxis dataKey="d" tickFormatter={tickDate} minTickGap={48} {...axis} />
            <YAxis yAxisId="left" domain={[0, 100]} ticks={[0, 10, 50, 90, 100]} interval={0} width={48} {...axis} />
            {priceOn && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={['auto', 'auto']}
                tickFormatter={fmtPriceAxis}
                width={54}
                {...axis}
              />
            )}
            <Tooltip
              {...tooltipStyle}
              formatter={(v: number, name: string) => (name === 'Price' ? fmtPrice(v) : Math.round(v))}
            />
            <Line yAxisId="left" dataKey="spec" name={specLabel} stroke="#f59e0b" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls={false} />
            <Line yAxisId="left" dataKey="hedger" name={hedgerLabel} stroke="#a855f7" strokeWidth={1.25} dot={false} isAnimationActive={false} connectNulls={false} />
            {priceOn && (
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
      </div>
    </section>
  );
}
