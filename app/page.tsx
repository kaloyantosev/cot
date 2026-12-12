import { getData, summarize, SECTORS } from '@/lib/cot';
import Overview, { type OverviewRow } from './Overview';

export default async function Home() {
  const { markets } = await getData();
  const rows: OverviewRow[] = markets.map((m) => {
    const { market, ...s } = summarize(m);
    return { id: market.id, name: market.name, sector: market.sector, ...s };
  });

  const accum = rows.filter((r) => r.oscPhase === 'Accumulation').length;
  const dist = rows.filter((r) => r.oscPhase === 'Distribution').length;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">COT Market Cycle across futures</h1>
        <p className="text-sm text-muted max-w-3xl">
          Denoised multi-participant Market Cycle Oscillator (−100 Accumulation to +100 Distribution) combining
          empirically weighted CFTC trader groups per asset class, filtered to remove 1–4 week rollover noise.
        </p>
        <p className="text-sm">
          <span className="text-up font-medium">{accum} Accumulation</span>
          <span className="text-muted"> · </span>
          <span className="text-down font-medium">{dist} Distribution</span>
          <span className="text-muted"> · {rows.length - accum - dist} mid-cycle</span>
        </p>
      </div>
      <Overview rows={rows} sectors={SECTORS} />
    </div>
  );
}
