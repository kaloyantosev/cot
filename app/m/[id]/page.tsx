import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import {
  CAVEATS,
  GROUPS,
  buildMarketStructure,
  compositeWeights,
  cotIndex,
  fmtDate,
  fmtInt,
  fmtSigned,
  getMarket,
  hedgerGroup,
  longShort,
  net,
  netPctOI,
  primary52WGroup,
  structuralFactorMeta,
  summarize,
  zScore,
} from '@/lib/cot';
import { getPrices } from '@/lib/prices';
import { EQUITY_INDEX_IDS, getEquityFlows } from '@/lib/equity-flows';
import IndexBar from '../../IndexBar';
import { PhaseTag } from '../../Overview';
import SectorIcon from '../../SectorIcon';
import Charts, { type ChartPoint } from './Charts';

export async function generateMetadata({ params }: { params: { id: string } }): Promise<Metadata> {
  const m = await getMarket(params.id);
  return { title: m ? `${m.name} (${m.id}) · COT Positioning` : 'COT Positioning' };
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold num">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export default async function MarketPage({ params }: { params: { id: string } }) {
  const m = await getMarket(params.id);
  if (!m) notFound();

  const s = summarize(m);
  const primary = primary52WGroup(m);
  const hedger = hedgerGroup(m);
  const groups = GROUPS[m.report];
  const last = m.rows[m.rows.length - 1];
  const prev = m.rows[m.rows.length - 2];

  const dates = m.rows.map((r) => r.d);
  const isEquityIndex = EQUITY_INDEX_IDS.has(m.id);
  const [prices, eqFlows] = await Promise.all([
    getPrices(m.id, dates),
    isEquityIndex ? getEquityFlows(m.id, dates) : Promise.resolve(null),
  ]);
  const structure = buildMarketStructure(m, prices);
  const compMeta = compositeWeights(m);
  const structMeta = structuralFactorMeta(m);
  const lastStruct = structure[structure.length - 1];
  const points: ChartPoint[] = m.rows.map((r, i) => {
    const st = structure[i];
    const ef = eqFlows?.get(r.d);
    const p: ChartPoint = {
      d: r.d,
      price: prices.get(r.d) ?? null,
      osc: st.osc,
      oscDelta4: st.oscDelta4,
      oscPhase: st.oscPhase,
      fuel: st.fuel,
      oiChg4Pct: st.oiChg4Pct,
      algo: ef?.algo ?? null,
      insider: ef?.insider ?? null,
      ctaPct: ef?.ctaPct ?? null,
      volAlloc: ef?.volAlloc ?? null,
      insiderBuyPct: ef?.insiderBuyPct ?? null,
      dixPct: ef?.dixPct ?? null,
      grossLongPct: st.grossLongPct,
      grossShortPct: st.grossShortPct,
      grossLong: st.grossLong,
      grossShort: st.grossShort,
      lsRatio: st.lsRatio,
      hedgerNetPct: st.hedgerNetPct,
      grossLongZ: st.grossLongZ,
      grossShortZ: st.grossShortZ,
      krtStructZ: st.krtStructZ,
      effortDivZ: st.effortDivZ,
    };
    for (const g of groups) p[g.key] = Math.round(netPctOI(r, g.key) * 10) / 10;
    return p;
  });

  const table = groups.map((g) => {
    const series = m.rows.map((r) => netPctOI(r, g.key));
    const [l, sh] = longShort(last, g.key);
    return {
      g,
      long: l,
      short: sh,
      net: l - sh,
      chg: net(last, g.key) - net(prev, g.key),
      pct: series[series.length - 1],
      idx: cotIndex(series),
      z: zScore(series),
    };
  });

  const caveat = CAVEATS[m.id];

  return (
    <div className="space-y-8">
      <div className="space-y-3">
        <Link href="/" className="text-sm text-muted hover:text-fg">
          ← All markets
        </Link>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{m.name}</h1>
          <span className="font-mono text-sm text-muted">{m.id}</span>
          <PhaseTag phase={s.oscPhase} />
        </div>
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
          <SectorIcon sector={m.sector} className="h-3.5 w-3.5" />
          <span>{m.sector}</span>
          <span>· CFTC code {m.code} · {m.report === 'tff' ? 'Traders in Financial Futures' : 'Disaggregated'} report · positions as of {fmtDate(last.d)} · {m.rows.length} weeks since {fmtDate(m.rows[0].d)}</span>
        </p>
        {caveat && (
          <p className="rounded-lg border border-line bg-surface px-4 py-3 text-sm">
            <span className="font-medium">Read with care: </span>
            {caveat}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label={`${s.specLabel} net`}
          value={`${fmtSigned(s.specPct, 1)}% OI`}
          sub={`${fmtSigned(s.specNet)} · L/S ${lastStruct.lsRatio !== null ? `${lastStruct.lsRatio.toFixed(2)}×` : '—'}`}
        />
        <Stat
          label="Zero-Lag Cycle (4W ZLEMA)"
          value={fmtSigned(s.osc, 1)}
          sub={`${s.oscPhase} · ${lastStruct.fuel}`}
        />
        <Stat label="COT Index 3Y" value={Math.round(s.specIndex)} sub={`26W: ${Math.round(s.specIndex26)} · Z ${fmtSigned(s.specZ, 2)}`} />
        <Stat
          label="Open interest"
          value={fmtInt(s.oi)}
          sub={`${fmtSigned(s.oiChg, 1)}% w/w${lastStruct.oiChg4Pct !== null ? ` · ${fmtSigned(lastStruct.oiChg4Pct, 1)}% 4w` : ''}`}
        />
      </div>

      {s.divergence && (
        <p className="text-sm">
          <span className="text-accent">◆</span> {s.specLabel} (index {Math.round(s.specIndex)}) and {hedger.label}{' '}
          (index {Math.round(s.hedgerIndex)}) sit at opposite ends of their 3-year ranges: hedgers are taking the other
          side of a stretched position.
        </p>
      )}

      <Charts
        points={points}
        compositeMeta={compMeta}
        primaryLabel={primary.label}
        hedgerLabel={hedger.label}
        structMeta={structMeta}
      />

      <section className="space-y-3">
        <h2 className="font-semibold">All trader groups · {fmtDate(last.d)}</h2>
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2.5 font-medium">Group</th>
                <th className="px-3 py-2.5 font-medium text-right">Long</th>
                <th className="px-3 py-2.5 font-medium text-right">Short</th>
                <th className="px-3 py-2.5 font-medium text-right">Net</th>
                <th className="px-3 py-2.5 font-medium text-right">Δ 1W</th>
                <th className="px-3 py-2.5 font-medium text-right">Net % OI</th>
                <th className="px-3 py-2.5 font-medium text-right">COT Index 3Y</th>
                <th className="px-4 py-2.5 font-medium text-right">Z 3Y</th>
              </tr>
            </thead>
            <tbody>
              {table.map((t) => (
                <tr key={t.g.key} className="border-t border-line/60">
                  <td className="px-4 py-2">
                    <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: t.g.color }} />
                    {t.g.label}
                    {t.g.key === primary.key && <span className="ml-1.5 text-xs text-muted">primary</span>}
                    {t.g.key !== primary.key && t.g.role === 'spec' && (
                      <span className="ml-1.5 text-xs text-muted">leveraged</span>
                    )}
                    {t.g.role === 'hedger' && <span className="ml-1.5 text-xs text-muted">hedgers</span>}
                  </td>
                  <td className="px-3 py-2 text-right num">{fmtInt(t.long)}</td>
                  <td className="px-3 py-2 text-right num">{fmtInt(t.short)}</td>
                  <td className={`px-3 py-2 text-right num ${t.net >= 0 ? 'text-up' : 'text-down'}`}>{fmtSigned(t.net)}</td>
                  <td className="px-3 py-2 text-right num text-muted">{fmtSigned(t.chg)}</td>
                  <td className="px-3 py-2 text-right num">{fmtSigned(t.pct, 1)}%</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end">
                      <IndexBar value={t.idx} width="w-20" />
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right num">{fmtSigned(t.z, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">
          Net excludes spread positions, so nets across all groups sum to zero.
          {m.report === 'disagg' &&
            ' Commercials = Producer/Merchant + Swap Dealers (the legacy “commercial” definition), shown alongside its two parts.'}
        </p>
      </section>
    </div>
  );
}
