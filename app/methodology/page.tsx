import type { Metadata } from 'next';
import { getData, fmtDate, releaseDate } from '@/lib/cot';

export const metadata: Metadata = { title: 'Methodology · COT Positioning' };

function H({ children }: { children: React.ReactNode }) {
  return <h2 className="pt-4 text-lg font-semibold">{children}</h2>;
}

export default async function Methodology() {
  const data = await getData();
  return (
    <article className="max-w-3xl space-y-4 text-[15px] leading-relaxed">
      <h1 className="text-2xl font-semibold tracking-tight">Methodology</h1>

      <H>Data &amp; Timing</H>
      <p>
        Weekly <em>futures-only</em> Commitments of Traders reports from the CFTC Public Reporting API: Traders in
        Financial Futures (TFF) for equity indices, Treasuries and currencies, and Disaggregated reports for
        commodities. History starts in June 2006 (the earliest date published by the CFTC for TFF and Disaggregated
        reports). Markets are matched by CFTC contract code so periodic renames (e.g. crude oil and copper in 2022)
        never break a series. A GitHub Action refreshes CFTC and SEC Form 4 data every weekend, and every request
        checks the CFTC API for newer releases.
      </p>
      <p>
        <strong>Release schedule.</strong> Positions reflect Tuesday close and are published the following Friday at
        15:30 ET. The latest report holds positions from {fmtDate(data.asOf)}, released{' '}
        {fmtDate(releaseDate(data.asOf))}. Any backtest must align to the Friday release date to avoid a three-day
        look-ahead.
      </p>

      <H>Primary Participants by Asset Class</H>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <strong>Equity Indices &amp; Rates (TFF):</strong> primary benchmark = <em>Asset Managers</em> (real-money
          pensions, mutual funds, ETFs); hedgers = <em>Dealers</em>. Leveraged Funds are dominated by relative-value
          and cash–futures Treasury basis trades rather than directional bets.
        </li>
        <li>
          <strong>Currencies / FX (TFF):</strong> primary benchmark = <em>Leveraged Funds</em> (macro hedge funds and
          CTAs); hedgers = <em>Dealers</em>.
        </li>
        <li>
          <strong>Commodities (Disaggregated):</strong> primary benchmark = <em>Managed Money</em>; hedgers ={' '}
          <em>Commercials</em> (Producer/Merchant + Swap Dealers combined for the table, and split into structural
          producers vs. short-term liquidity-providing swap dealers inside the cycle oscillator).
        </li>
      </ul>

      <H>3-Chart Low-Lag Analytical Framework</H>
      <p>
        Standard smoothed COT oscillators suffer 4–5 weeks of mathematical filter lag on top of CFTC&apos;s three-day
        Tuesday-to-Friday publication delay. Each market page therefore presents three complementary low-lag models
        validated across 2006–2026 futures history:
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong>Chart 01 — Capital-Flow Structure &amp; Zero-Lag Cycle (4W ZLEMA):</strong> replaces slow 13W flows
          and 10W filters with fast 4-week participant flows and a causal 4-week Zero-Lag EMA (
          <code className="font-mono text-xs">2x[t] − x[t−lag]</code>), cutting turn lag to 1–2 weeks while improving
          13-week return spreads. Paired with a zero-lag 4-state <em>Price × Open Interest × Gross Long/Short</em> fuel
          classifier (<em>Fresh Longs</em>, <em>Short Squeeze Fuel</em>, <em>Short Covering</em>,{' '}
          <em>Blow-off Risk</em>, <em>Long Flush</em>). Weights: Commodities (Producer 3Y Z +30%, Managed Money 4W flow
          +25%, Swap Dealers 4W flow −25%, Other 52W Z +20%); Equities (Asset Mgr 52W Z +25% &amp; 4W flow +20%,
          Dealers 52W Z −20% &amp; 4W flow −15%, Other 52W Z +20%); Rates (Dealers 4W flow −25% &amp; 52W Z −15%, Other
          52W Z +25%, Asset Mgr 4W flow +15%, Leveraged 3Y Z +20%); FX (Leveraged 4W flow −30% &amp; 52W Z −20%,
          Dealers 52W Z +20%, Asset Mgr 4W flow +15%, Other 3Y Z −15%).
        </li>
        <li>
          <strong>Chart 02 — Gross Long vs. Gross Short (Squeeze &amp; Dry Powder):</strong> zero netting and zero
          smoothing (0w lag). Plots primary Gross Long %OI, Gross Short %OI, and Hedger/Dealer Net %OI separately to
          reveal trend conviction, crowded short-squeeze fuel, and hollow rallies where gross shorts have vanished.
        </li>
        <li>
          <strong>Chart 03 — Kang–Rouwenhorst–Tang Split (Effort-vs-Result Divergence + Structural Tailwind):</strong>{' '}
          explicitly separates the slow structural risk premium (<em>Producer 3Y Z</em> in Commodities,{' '}
          <em>Dealer 52W Z</em> in Equities/FX, <em>Other Reportables 52W Z</em> in Rates; blue line &gt; 0 = bullish
          tailwind) from the fast 4-week <em>Effort-vs-Result Divergence</em> histogram (
          <code className="font-mono text-xs">4W Spec Flow Z − 4W Price Return Z</code>: green bars &lt; 0 mark panic
          selling absorbed by price; red bars &gt; 0 mark heavy buying stalled by supply).
        </li>
      </ul>

      <H>Equity Indices: Algos &amp; Insiders Overlays</H>
      <p>
        On the four U.S. equity index pages (ES, NQ, RTY, YM), two additional Friday end-of-week participant
        oscillators share the same −100 (Accumulation / Bullish edge) to +100 (Distribution / Top risk) scale:
      </p>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <strong>Algos (cyan):</strong> systematic positioning combining multi-horizon CTA time-series momentum
          (20/60/120/200-day volatility-scaled trend, 55%), Volatility-Control target equity allocation (35%), and
          SqueezeMetrics options dealer Gamma Exposure (GEX, 10%), smoothed with a causal 6-week Ehlers SuperSmoother.
        </li>
        <li>
          <strong>Insiders (amber):</strong> corporate &amp; institutional accumulation combining SEC EDGAR Form 4
          open-market purchase ratio <code className="font-mono text-xs">P/(P+S)</code> (quarterly SEC census since
          2006 plus weekly live EDGAR XML sampling) and SqueezeMetrics Dark-Pool Index (DIX), inverted so heavy insider
          buying plots negative (Accumulation) and heavy selling plots positive (Distribution).
        </li>
      </ul>

      <H>Supporting Table Metrics</H>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <strong>Net % of open interest</strong> = (long − short) / open interest, excluding spreads so all groups sum
          to zero.
        </li>
        <li>
          <strong>COT Index (3Y / 26W)</strong> = 100 × (current − min) / (max − min) over the trailing 156 or 26
          weeks, showing where the primary group sits within its range (0 = most bearish, 100 = most bullish).
        </li>
        <li>
          <strong>Z-score (3Y)</strong> = (current − mean) / standard deviation over 156 weeks.
        </li>
        <li>
          <strong>Divergence ◆</strong>: primary group 3Y COT Index ≥ 80 while hedgers ≤ 20, or the reverse (disabled
          on Rates where Treasury basis-trade mechanics distort raw min–max splits).
        </li>
      </ul>

      <H>How to Use It, and the Limits</H>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          Extremes are a <em>conditioning variable</em>, not a timing trigger. Crowded regimes can persist while a
          trend runs; the edge improves when price momentum stalls or multiple participants align.
        </li>
        <li>
          Physical commodity signals reflect real commercial hedging and are structurally cleaner than financial
          futures, where positions often represent one leg of an index-replication, carry, or basis trade.
        </li>
        <li>
          The Dollar Index (DX) moves inversely to EUR, JPY, GBP, AUD, CAD, and CHF futures; read it alongside the
          individual currency contracts.
        </li>
      </ul>
    </article>
  );
}
