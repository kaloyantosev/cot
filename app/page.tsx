import Link from 'next/link';
import { getData, summarize, SECTORS, fmtDate, fmtSigned } from '@/lib/cot';
import Overview, { type OverviewRow } from './Overview';

export default async function Home() {
  const { asOf, markets } = await getData();
  const rows: OverviewRow[] = markets.map((m) => {
    const { market, ...s } = summarize(m);
    return { id: market.id, name: market.name, sector: market.sector, ...s };
  });

  const accum = rows.filter((r) => r.oscPhase === 'Accumulation').sort((a, b) => a.osc - b.osc);
  const dist = rows.filter((r) => r.oscPhase === 'Distribution').sort((a, b) => b.osc - a.osc);
  const midCount = rows.length - accum.length - dist.length;
  const total = rows.length || 1;

  return (
    <div className="space-y-5">
      {/* Institutional Terminal Telemetry Header */}
      <section className="rounded-lg border border-line bg-surface">
        <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="font-mono text-[11px] uppercase tracking-widest text-muted">
              CFTC Futures Positioning · Zero-Lag 4W ZLEMA · Gross L/S · KRT Divergence
            </div>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Cross-Asset Market Cycle Monitor</h1>
          </div>

          {/* Proportional Regime Telemetry */}
          <div className="flex flex-wrap items-center gap-4 lg:gap-6">
            <div className="grid grid-cols-3 divide-x divide-line rounded border border-line bg-bg/70 font-mono text-xs num">
              <div className="px-3 py-1.5">
                <div className="text-[10px] uppercase tracking-wider text-muted">Accum</div>
                <div className="mt-0.5 text-sm font-semibold text-up">{accum.length}</div>
              </div>
              <div className="px-3 py-1.5">
                <div className="text-[10px] uppercase tracking-wider text-muted">Mid</div>
                <div className="mt-0.5 text-sm font-semibold text-fg">{midCount}</div>
              </div>
              <div className="px-3 py-1.5">
                <div className="text-[10px] uppercase tracking-wider text-muted">Dist</div>
                <div className="mt-0.5 text-sm font-semibold text-down">{dist.length}</div>
              </div>
            </div>

            <div className="hidden sm:flex flex-col gap-1.5 min-w-[180px]">
              <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-muted">
                <span>Regime Mix</span>
                <span className="num">{fmtDate(asOf)}</span>
              </div>
              <div className="flex h-2 w-full overflow-hidden rounded-sm bg-line/70" aria-hidden>
                {accum.length > 0 && (
                  <div className="bg-up" style={{ width: `${(accum.length / total) * 100}%` }} />
                )}
                {midCount > 0 && (
                  <div className="bg-muted/35" style={{ width: `${(midCount / total) * 100}%` }} />
                )}
                {dist.length > 0 && (
                  <div className="bg-down" style={{ width: `${(dist.length / total) * 100}%` }} />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Extreme Signals Ticker Strip */}
        <div className="grid grid-cols-1 divide-y divide-line border-t border-line bg-bg/40 md:grid-cols-2 md:divide-x md:divide-y-0">
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2 text-xs">
            <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-up">
              Accumulation ≤ −50
            </span>
            {accum.length === 0 ? (
              <span className="font-mono text-[11px] text-muted">NONE</span>
            ) : (
              accum.map((r) => (
                <Link
                  key={r.id}
                  href={`/m/${r.id}`}
                  title={`${r.name}: ${fmtSigned(r.osc, 1)}`}
                  className="inline-flex items-center gap-1 rounded border border-up/30 bg-up/10 px-1.5 py-0.5 font-mono text-[11px] text-up transition-colors hover:bg-up/20 num"
                >
                  <span className="font-semibold">{r.id}</span>
                  <span>{fmtSigned(r.osc, 0)}</span>
                </Link>
              ))
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2 text-xs">
            <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-down">
              Distribution ≥ +50
            </span>
            {dist.length === 0 ? (
              <span className="font-mono text-[11px] text-muted">NONE</span>
            ) : (
              dist.map((r) => (
                <Link
                  key={r.id}
                  href={`/m/${r.id}`}
                  title={`${r.name}: ${fmtSigned(r.osc, 1)}`}
                  className="inline-flex items-center gap-1 rounded border border-down/30 bg-down/10 px-1.5 py-0.5 font-mono text-[11px] text-down transition-colors hover:bg-down/20 num"
                >
                  <span className="font-semibold">{r.id}</span>
                  <span>{fmtSigned(r.osc, 0)}</span>
                </Link>
              ))
            )}
          </div>
        </div>
      </section>

      <Overview rows={rows} sectors={SECTORS} />
    </div>
  );
}
