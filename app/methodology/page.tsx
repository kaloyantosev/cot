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

      <H>Market Cycle Oscillator (−100 to +100)</H>
      <p>
        Each market&apos;s primary chart plots a causal, denoised multi-participant oscillator built on normalized
        net % of open interest, combining trailing level z-scores (52W / 3Y) with 13-week positioning velocity (Briese
        Movement Index) and weighted by empirically validated participant interactions across 2006–2026 (grounded in
        Kang, Rouwenhorst &amp; Tang <em>JF</em> 2020; Dewally et al. <em>RFS</em> 2013; Williams WILLCO; and Fed/OFR
        TFF basis-trade research):
      </p>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <strong>Commodities:</strong> Producer/Merchant 3Y Z (+30%), Managed Money 13W flow (+25%), Swap Dealers
          13W flow (−25%), Other Reportables 52W Z (+20%).
        </li>
        <li>
          <strong>Equities:</strong> Asset Managers 52W Z (+25%) &amp; 13W flow (+20%), Dealers 52W Z (−20%) &amp; 13W
          flow (−15%), Other Reportables 52W Z (+20%). Leveraged Funds are excluded due to noise/basis-trade
          cancellation.
        </li>
        <li>
          <strong>Rates:</strong> Dealers 13W flow (−25%) &amp; 52W Z (−15%), Other Reportables 52W Z (+25%), Asset
          Managers 13W flow (+15%), Leveraged Funds 3Y Z (+20%).
        </li>
        <li>
          <strong>FX:</strong> Leveraged Funds 13W flow (−30%) &amp; 52W Z (−20%), Dealers 52W Z (+20%), Asset Managers
          13W flow (+15%), Other Reportables 3Y Z (−15%).
        </li>
      </ul>
      <p>
        The raw composite z-score passes through a causal <strong>10-week Ehlers 2-pole Butterworth SuperSmoother</strong>{' '}
        (zero look-ahead, resetting cleanly across multi-month hiatuses such as RTY 2008–2017) before{' '}
        <code className="font-mono text-xs">tanh</code> scaling to −100…+100. This cuts 1–4 week rollover whipsaws by
        over 60% while preserving real multi-month cycles.
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          <strong>Accumulation (≤ −50):</strong> washed-out / contrarian bullish positioning edge.
        </li>
        <li>
          <strong>Distribution (≥ +50):</strong> stretched / crowded bullish positioning with elevated top risk.
        </li>
        <li>
          <strong>Markup / Sell-off / Unwind / Equilibrium:</strong> transitional mid-cycle states classified from the
          oscillator level and its 4-week velocity (Δ4W).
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
