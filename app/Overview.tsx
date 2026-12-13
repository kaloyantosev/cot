'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { fmtSigned } from '@/lib/format';
import type { CompositePhase } from '@/lib/cot';
import IndexBar from './IndexBar';
import SectorIcon, { SECTOR_CODE } from './SectorIcon';

export interface OverviewRow {
  id: string;
  name: string;
  sector: string;
  specLabel: string;
  specNet: number;
  specPct: number;
  specChgPct: number;
  specIndex: number;
  specIndex26: number;
  specZ: number;
  hedgerIndex: number;
  osc: number;
  oscDelta4: number | null;
  oscPhase: CompositePhase;
  divergence: boolean;
}

type SortKey = 'sector' | 'specPct' | 'specChgPct' | 'specIndex' | 'specIndex26' | 'specZ' | 'osc' | 'oscDelta4';
type QuickFilter = 'All' | 'Accumulation' | 'Distribution' | 'Divergence';

const EQUITY_TRIAD = new Set(['ES', 'NQ', 'RTY', 'YM']);

const COLS: { key: SortKey; label: string; title: string }[] = [
  { key: 'specPct', label: 'Net % OI', title: 'Primary group net position as % of open interest' },
  { key: 'specChgPct', label: 'Δ 1W', title: 'Week-over-week change in net % of OI (percentage points)' },
  { key: 'specIndex', label: 'COT 3Y', title: 'Primary group net % OI within its 3-year range (0–100)' },
  { key: 'specIndex26', label: '26W', title: 'Same index over the trailing 26 weeks' },
  { key: 'specZ', label: 'Z 3Y', title: 'Standard deviations from the 3-year mean' },
  { key: 'osc', label: '4W ZLEMA', title: 'Zero-lag 4W ZLEMA multi-participant positioning (−100 Accumulation to +100 Distribution, 1–2w lag)' },
  { key: 'oscDelta4', label: 'Δ 4W', title: '4-week oscillator velocity' },
];

const PHASE_COLOR: Record<CompositePhase, string> = {
  Accumulation: 'text-up',
  'Sell-off': 'text-sky-600 dark:text-cyan-400',
  Markup: 'text-up',
  Equilibrium: 'text-muted',
  Unwind: 'text-amber-600 dark:text-orange-400',
  Distribution: 'text-down',
};

export function PhaseTag({ phase }: { phase: CompositePhase }) {
  const cls =
    phase === 'Accumulation' || phase === 'Markup'
      ? 'border-up/25 bg-up/10 text-up'
      : phase === 'Distribution'
      ? 'border-down/25 bg-down/10 text-down'
      : phase === 'Sell-off'
      ? 'border-sky-500/25 bg-sky-500/10 text-sky-600 dark:border-cyan-400/25 dark:bg-cyan-500/10 dark:text-cyan-400'
      : phase === 'Unwind'
      ? 'border-amber-500/25 bg-amber-500/10 text-amber-600 dark:border-orange-400/25 dark:bg-orange-500/10 dark:text-orange-400'
      : 'border-transparent text-muted';
  return (
    <span className={`inline-block whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium ${cls}`}>
      {phase}
    </span>
  );
}

/** Centered-zero bipolar micro-meter (−100 left = green Accumulation, +100 right = red Distribution). */
function BipolarBar({ value, width = 'w-16' }: { value: number; width?: string }) {
  const clamped = Math.max(-100, Math.min(100, value));
  const mag = Math.abs(clamped) / 2; // 0..50% of total track width
  const color = clamped <= -50 ? 'bg-up' : clamped >= 50 ? 'bg-down' : clamped < 0 ? 'bg-up/65' : 'bg-down/65';
  return (
    <div className={`relative h-1.5 ${width} rounded-sm bg-line/70`} aria-hidden>
      <div className="absolute inset-y-0 left-1/2 w-px bg-muted/50" />
      <div
        className={`absolute inset-y-0 rounded-sm ${color}`}
        style={clamped < 0 ? { right: '50%', width: `${mag}%` } : { left: '50%', width: `${mag}%` }}
      />
    </div>
  );
}

export default function Overview({ rows, sectors }: { rows: OverviewRow[]; sectors: string[] }) {
  const [sector, setSector] = useState('All');
  const [quick, setQuick] = useState<QuickFilter>('All');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'sector', desc: false });

  const sectorStats = useMemo(() => {
    return sectors.map((s) => {
      const list = rows.filter((r) => r.sector === s);
      const avg = list.length ? list.reduce((acc, r) => acc + r.osc, 0) / list.length : 0;
      const accum = list.filter((r) => r.oscPhase === 'Accumulation').length;
      const dist = list.filter((r) => r.oscPhase === 'Distribution').length;
      return { sector: s, count: list.length, avg, accum, dist };
    });
  }, [rows, sectors]);

  const sectorAvgMap = useMemo(() => new Map(sectorStats.map((x) => [x.sector, x.avg])), [sectorStats]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const r = rows.filter((x) => {
      if (sector !== 'All' && x.sector !== sector) return false;
      if (quick === 'Accumulation' && x.oscPhase !== 'Accumulation') return false;
      if (quick === 'Distribution' && x.oscPhase !== 'Distribution') return false;
      if (quick === 'Divergence' && !x.divergence) return false;
      if (q && !x.id.toLowerCase().includes(q) && !x.name.toLowerCase().includes(q) && !x.sector.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
    if (sort.key === 'sector') return r;
    const k = sort.key;
    return [...r].sort((a, b) => {
      const av = a[k] ?? -999;
      const bv = b[k] ?? -999;
      return sort.desc ? bv - av : av - bv;
    });
  }, [rows, sector, quick, query, sort]);

  const toggle = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: true }));

  const isFiltered = sector !== 'All' || quick !== 'All' || query.trim() !== '' || sort.key !== 'sector';
  let lastSector = '';

  return (
    <div className="space-y-4">
      {/* 7-Asset-Class Terminal Sector Matrix */}
      <section aria-label="Asset classes" className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {sectorStats.map((st) => {
          const active = sector === st.sector;
          const avgColor =
            st.avg <= -25 ? 'text-up' : st.avg >= 25 ? 'text-down' : 'text-fg';
          return (
            <button
              key={st.sector}
              type="button"
              onClick={() => setSector(active ? 'All' : st.sector)}
              className={`group flex flex-col justify-between rounded-lg border p-3 text-left transition-colors ${
                active
                  ? 'border-fg bg-fg/[0.04] ring-1 ring-fg/20'
                  : 'border-line bg-surface hover:border-muted/70'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className={`inline-flex items-center gap-1.5 ${active ? 'text-fg' : 'text-muted group-hover:text-fg'}`}>
                  <SectorIcon sector={st.sector} className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider">{st.sector}</span>
                </span>
                <span className="font-mono text-[10px] text-muted">{SECTOR_CODE[st.sector] ?? st.count}</span>
              </div>

              <div className="mt-2.5 flex items-baseline justify-between gap-2">
                <span className={`font-mono text-base font-semibold num ${avgColor}`}>{fmtSigned(st.avg, 0)}</span>
                <div className="flex items-center gap-1 font-mono text-[10px] num">
                  {st.accum > 0 && <span className="text-up">{st.accum}A</span>}
                  {st.dist > 0 && <span className="text-down">{st.dist}D</span>}
                  {st.accum === 0 && st.dist === 0 && <span className="text-muted">{st.count} MKT</span>}
                </div>
              </div>

              <div className="mt-2">
                <BipolarBar value={st.avg} width="w-full" />
              </div>
            </button>
          );
        })}
      </section>

      {/* Terminal Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {(['All', 'Accumulation', 'Distribution', 'Divergence'] as QuickFilter[]).map((f) => {
            const active = quick === f;
            const label =
              f === 'All' ? 'ALL' : f === 'Accumulation' ? 'ACCUM ≤ −50' : f === 'Distribution' ? 'DIST ≥ +50' : 'DIV ◆';
            return (
              <button
                key={f}
                type="button"
                onClick={() => setQuick(f)}
                className={`rounded px-2 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors ${
                  active ? 'bg-fg text-bg font-medium' : 'text-muted hover:bg-bg hover:text-fg'
                }`}
              >
                {label}
              </button>
            );
          })}
          {sector !== 'All' && (
            <button
              type="button"
              onClick={() => setSector('All')}
              className="ml-1 inline-flex items-center gap-1 rounded border border-line bg-bg px-2 py-0.5 font-mono text-[11px] text-fg hover:border-muted"
            >
              <SectorIcon sector={sector} className="h-3 w-3" />
              <span>{sector}</span>
              <span className="text-muted">×</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter ticker / market..."
              aria-label="Filter ticker or market"
              className="w-44 sm:w-52 rounded border border-line bg-bg px-2.5 py-1 font-mono text-xs text-fg placeholder:text-muted focus:border-muted focus:outline-none"
            />
          </div>
          {isFiltered && (
            <button
              type="button"
              onClick={() => {
                setSector('All');
                setQuick('All');
                setQuery('');
                setSort({ key: 'sector', desc: false });
              }}
              className="font-mono text-[11px] uppercase tracking-wider text-accent hover:text-fg"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Main Institutional Positioning Table */}
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b border-line bg-bg/50 text-left font-mono text-[11px] uppercase tracking-wider text-muted">
              <th className="px-4 py-2.5 font-medium">Market</th>
              {COLS.map((c) => (
                <th key={c.key} className="px-3 py-2.5 font-medium text-right" title={c.title}>
                  <button type="button" onClick={() => toggle(c.key)} className="hover:text-fg">
                    {c.label}
                    {sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
                  </button>
                </th>
              ))}
              <th className="px-4 py-2.5 font-medium">Phase</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center font-mono text-xs text-muted">
                  NO MARKETS MATCH CURRENT FILTER
                </td>
              </tr>
            ) : (
              shown.map((r) => {
                const header = sort.key === 'sector' && sector === 'All' && r.sector !== lastSector;
                lastSector = r.sector;
                const sAvg = sectorAvgMap.get(r.sector) ?? 0;
                return [
                  header && (
                    <tr key={`h-${r.sector}`} className="border-t border-line bg-bg/70">
                      <td colSpan={9} className="px-4 py-1.5">
                        <div className="flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-muted">
                          <span className="inline-flex items-center gap-2 font-semibold text-fg/85">
                            <SectorIcon sector={r.sector} className="h-3.5 w-3.5 text-muted" />
                            <span>{r.sector}</span>
                          </span>
                          <span className="num text-[10px]">AVG CYCLE {fmtSigned(sAvg, 0)}</span>
                        </div>
                      </td>
                    </tr>
                  ),
                  <tr key={r.id} className="border-t border-line/60 transition-colors hover:bg-bg/60">
                    <td className="px-4 py-2">
                      <Link href={`/m/${r.id}`} className="group flex items-center gap-2.5">
                        <span className="inline-block w-9 shrink-0 rounded border border-line/80 bg-bg/70 py-0.5 text-center font-mono text-[11px] font-semibold text-fg group-hover:border-accent/60 group-hover:text-accent">
                          {r.id}
                        </span>
                        <span className="truncate font-medium group-hover:text-accent">{r.name}</span>
                        {EQUITY_TRIAD.has(r.id) && (
                          <span
                            title="Includes Algos (CTA+VolCtrl+GEX) and Insiders (Form 4+DIX) overlays"
                            className="rounded border border-line bg-bg px-1 py-px font-mono text-[9px] uppercase tracking-wider text-muted"
                          >
                            3P
                          </span>
                        )}
                        {r.divergence && (
                          <span
                            title="Primary group and hedgers sit at opposite 3Y extremes"
                            className="text-xs text-accent"
                          >
                            ◆
                          </span>
                        )}
                      </Link>
                    </td>
                    <td className={`px-3 py-2 text-right font-mono text-xs num ${r.specPct >= 0 ? 'text-up' : 'text-down'}`}>
                      {fmtSigned(r.specPct, 1)}%
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs num text-muted">
                      {fmtSigned(r.specChgPct, 1)}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end">
                        <IndexBar value={r.specIndex} width="w-20" />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs num text-muted">{Math.round(r.specIndex26)}</td>
                    <td className="px-3 py-2 text-right font-mono text-xs num">{fmtSigned(r.specZ, 1)}</td>
                    <td className="px-3 py-2" title={`${r.oscPhase}: ${fmtSigned(r.osc, 1)}`}>
                      <div className="flex items-center justify-end gap-2">
                        <BipolarBar value={r.osc} width="w-16" />
                        <span className={`w-8 text-right font-mono text-xs font-semibold num ${PHASE_COLOR[r.oscPhase]}`}>
                          {fmtSigned(r.osc, 0)}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-xs num text-muted">
                      {r.oscDelta4 !== null ? fmtSigned(r.oscDelta4, 0) : '—'}
                    </td>
                    <td className="px-4 py-2">
                      <PhaseTag phase={r.oscPhase} />
                    </td>
                  </tr>,
                ];
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="font-mono text-[11px] text-muted">
        4W ZLEMA: ≤ −50 ACCUMULATION · ≥ +50 DISTRIBUTION (1–2W LAG) · 3P = COT + ALGOS + INSIDERS · ◆ = PRIMARY /
        HEDGER 3Y DIVERGENCE · CLICK ANY TICKER FOR ALL 3 CHARTS
      </p>
    </div>
  );
}
