import { getData, summarize, SECTORS } from '@/lib/cot';
import Overview, { type OverviewRow } from './Overview';

export default async function Home() {
  const { markets } = await getData();
  const rows: OverviewRow[] = markets.map((m) => {
    const { market, ...s } = summarize(m);
    return { id: market.id, name: market.name, sector: market.sector, ...s };
  });

  const longs = rows.filter((r) => r.signal === 'Crowded long').length;
  const shorts = rows.filter((r) => r.signal === 'Crowded short').length;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">COT positioning across futures</h1>
        <p className="text-sm text-muted max-w-3xl">
          Primary directional group by asset class (Asset Managers in Equities &amp; Rates, Leveraged Funds in FX,
          Managed Money in commodities) plus the multi-participant Composite Oscillator (−100 Accumulation to +100
          Distribution).
        </p>
        <p className="text-sm">
          <span className="text-up font-medium">{longs} crowded long</span>
          <span className="text-muted"> · </span>
          <span className="text-down font-medium">{shorts} crowded short</span>
          <span className="text-muted"> · {rows.length - longs - shorts} neutral</span>
        </p>
      </div>
      <Overview rows={rows} sectors={SECTORS} />
    </div>
  );
}
