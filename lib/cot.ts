import { cache } from 'react';
import raw from '@/data/cot.json';
import { fetchReport, groupRows } from './cftc.mjs';
import type { Signal } from './format';

export * from './format';

// ─── Types ───────────────────────────────────────────────────────────────────

export type Report = 'tff' | 'disagg';
export type Pair = [long: number, short: number];

export interface Row {
  d: string; // report date (Tuesday positions; published the following Friday)
  oi: number;
  [group: string]: Pair | number | string;
}

export interface Market {
  id: string;
  name: string;
  sector: string;
  report: Report;
  code: string;
  rows: Row[];
}

interface Dataset {
  asOf: string;
  generatedAt: string;
  source: string;
  markets: Market[];
}

const bundled = raw as unknown as Dataset;
export const SECTORS = ['Equities', 'Rates', 'FX', 'Energy', 'Metals', 'Grains', 'Softs'];

/**
 * Bundled history plus any reports the CFTC has published since the last
 * commit of data/cot.json, fetched on every request so a refresh always shows
 * the newest report (deduped per request by cache()). Falls back to the bundled data if the CFTC API is down.
 */
export const getData = cache(async (): Promise<Dataset> => {
  try {
    const init = { cache: 'no-store' as const, signal: AbortSignal.timeout(8000) };
    // Re-fetch from the bundled latest date too, in case the CFTC revised it.
    const [tff, disagg] = await Promise.all([
      fetchReport('tff', bundled.asOf, init),
      fetchReport('disagg', bundled.asOf, init),
    ]);
    const fresh = groupRows('disagg', disagg, groupRows('tff', tff));
    const markets = bundled.markets.map((m) => {
      const extra = fresh.get(m.code);
      if (!extra) return m;
      const byDate = new Map(m.rows.map((r) => [r.d, r]));
      for (const [d, r] of extra) byDate.set(d, r as Row);
      return { ...m, rows: Array.from(byDate.values()).sort((a, b) => a.d.localeCompare(b.d)) };
    });
    const asOf = markets.reduce((max, m) => (m.rows[m.rows.length - 1].d > max ? m.rows[m.rows.length - 1].d : max), '');
    return { ...bundled, asOf, generatedAt: new Date().toISOString(), markets };
  } catch (e) {
    console.error('Live CFTC fetch failed, serving bundled data', e);
    return bundled;
  }
});

export async function getMarket(id: string): Promise<Market | undefined> {
  return (await getData()).markets.find((m) => m.id === id);
}

// ─── Trader groups ───────────────────────────────────────────────────────────

export interface Group {
  key: string;
  label: string;
  role: 'spec' | 'hedger' | 'other';
  color: string;
}

export const GROUPS: Record<Report, Group[]> = {
  tff: [
    { key: 'lev', label: 'Leveraged Funds', role: 'spec', color: '#f59e0b' },
    { key: 'asset', label: 'Asset Managers', role: 'other', color: '#3b82f6' },
    { key: 'dealer', label: 'Dealers', role: 'hedger', color: '#a855f7' },
    { key: 'other', label: 'Other Reportables', role: 'other', color: '#64748b' },
    { key: 'small', label: 'Non-reportable', role: 'other', color: '#94a3b8' },
  ],
  disagg: [
    { key: 'mm', label: 'Managed Money', role: 'spec', color: '#f59e0b' },
    { key: 'comm', label: 'Commercials (Prod + Swap)', role: 'hedger', color: '#a855f7' },
    { key: 'prod', label: 'Producer / Merchant', role: 'other', color: '#3b82f6' },
    { key: 'swap', label: 'Swap Dealers', role: 'other', color: '#14b8a6' },
    { key: 'other', label: 'Other Reportables', role: 'other', color: '#64748b' },
    { key: 'small', label: 'Non-reportable', role: 'other', color: '#94a3b8' },
  ],
};

export const specGroup = (m: Market) => GROUPS[m.report].find((g) => g.role === 'spec')!;
export const hedgerGroup = (m: Market) => GROUPS[m.report].find((g) => g.role === 'hedger')!;
/** Best primary trader group for 52W rolling extremes by asset class. */
export function primary52WGroup(m: Market): Group {
  if (m.report === 'tff' && (m.sector === 'Rates' || m.sector === 'Equities')) {
    return GROUPS.tff.find((g) => g.key === 'asset')!;
  }
  return specGroup(m);
}

function pair(row: Row, key: string): Pair {
  if (key === 'comm') {
    const p = row.prod as Pair;
    const s = row.swap as Pair;
    return [p[0] + s[0], p[1] + s[1]];
  }
  return row[key] as Pair;
}

export const longShort = pair;
export const net = (row: Row, key: string) => {
  const [l, s] = pair(row, key);
  return l - s;
};
/** Net position as a percentage of open interest — comparable across years. */
export const netPctOI = (row: Row, key: string) => (row.oi > 0 ? (net(row, key) / row.oi) * 100 : 0);
export const grossLongPctOI = (row: Row, key: string) => (row.oi > 0 ? (pair(row, key)[0] / row.oi) * 100 : 0);
export const grossShortPctOI = (row: Row, key: string) => (row.oi > 0 ? (pair(row, key)[1] / row.oi) * 100 : 0);

// ─── Statistics ──────────────────────────────────────────────────────────────

export const LOOKBACK = 156; // 3 years of weekly reports

/** COT Index: where the latest value sits in its trailing min–max range, 0–100. */
export function cotIndex(series: number[], window = LOOKBACK): number {
  const w = series.slice(-window);
  const lo = Math.min(...w);
  const hi = Math.max(...w);
  if (hi === lo) return 50;
  return ((w[w.length - 1] - lo) / (hi - lo)) * 100;
}

/** Z-score of the latest value against the trailing window. */
export function zScore(series: number[], window = LOOKBACK): number {
  const w = series.slice(-window);
  const mean = w.reduce((a, b) => a + b, 0) / w.length;
  const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / (w.length - 1));
  return sd > 0 ? (w[w.length - 1] - mean) / sd : 0;
}

// ─── Composite Cycle Oscillator (−100 to +100, all-history multi-participant) ─

export type CompositePhase =
  | 'Accumulation'
  | 'Sell-off'
  | 'Markup'
  | 'Equilibrium'
  | 'Unwind'
  | 'Distribution';

export interface CompositeWeight {
  key: string;
  label: string;
  metric: '52W Z' | '3Y Z' | '4W flow';
  weight: number;
}

export interface CompositePoint {
  val: number | null; // −100 (Accumulation) to +100 (Distribution), 4W ZLEMA zero-lag
  delta4: number | null; // 4-week velocity
  phase: CompositePhase | null;
}

export type FuelRegime =
  | 'Fresh Longs'
  | 'Short Squeeze Fuel'
  | 'Short Covering'
  | 'Blow-off Risk'
  | 'Long Flush'
  | 'Balanced';

export interface MarketStructurePoint {
  // Chart 1: Zero-lag 4W ZLEMA + 4-State Capital Flow Regime
  osc: number | null;
  oscDelta4: number | null;
  oscPhase: CompositePhase | null;
  fuel: FuelRegime;
  oiChg4Pct: number | null;
  // Chart 2: Unsmoothed Gross Long vs Gross Short + Hedger Net (% OI)
  grossLongPct: number;
  grossShortPct: number;
  grossLong: number;
  grossShort: number;
  lsRatio: number | null;
  hedgerNetPct: number;
  grossLongZ: number | null;
  grossShortZ: number | null;
  // Chart 3: Kang-Rouwenhorst-Tang Split (Slow Structural Tailwind + Fast Effort-vs-Result Divergence)
  krtStructZ: number | null; // positive = bullish tailwind, negative = bearish headwind
  effortDivZ: number | null; // 4W Spec Flow Z - 4W Price Return Z (negative = absorption bottom, positive = absorption top)
}

export interface StructuralFactorMeta {
  label: string;
  window: '52W' | '3Y';
  sign: 1 | -1; // +1 = higher net is bullish tailwind; -1 = lower net is bullish tailwind
  edge13W: string;
}

export function structuralFactorMeta(m: Market): StructuralFactorMeta {
  if (m.report === 'disagg') {
    return { label: 'Producer/Merchant Net', window: '3Y', sign: -1, edge13W: '+3.04% 13W' };
  }
  if (m.sector === 'Equities') {
    return { label: 'Dealer Net', window: '52W', sign: 1, edge13W: '+1.93% 13W · 0w lag' };
  }
  if (m.sector === 'Rates') {
    return { label: 'Other Reportables Net', window: '52W', sign: -1, edge13W: '+1.28% 13W' };
  }
  return { label: 'Dealer Net', window: '52W', sign: -1, edge13W: '+0.80% 13W' };
}

/**
 * Empirically validated participant interactions by asset class (2006–2026 CFTC study
 * grounded in Kang, Rouwenhorst & Tang JF 2020, Dewally et al. RFS 2013, Williams WILLCO,
 * and Fed/OFR TFF basis-trade research). Uses fast 4W flows (replacing lagging 13W flows).
 * Negative values = Accumulation / Bullish edge; positive = Distribution / Top risk.
 */
export function compositeWeights(m: Market): CompositeWeight[] {
  const byKey = new Map(GROUPS[m.report].map((g) => [g.key, g.label]));
  const pick = (items: [string, CompositeWeight['metric'], number][]): CompositeWeight[] =>
    items.map(([key, metric, weight]) => ({ key, label: byKey.get(key) ?? key, metric, weight }));

  if (m.report === 'disagg') {
    return pick([
      ['prod', '3Y Z', 0.3],
      ['mm', '4W flow', 0.25],
      ['swap', '4W flow', -0.25],
      ['other', '52W Z', 0.2],
    ]);
  }
  if (m.sector === 'Rates') {
    return pick([
      ['dealer', '4W flow', -0.25],
      ['dealer', '52W Z', -0.15],
      ['other', '52W Z', 0.25],
      ['asset', '4W flow', 0.15],
      ['lev', '3Y Z', 0.2],
    ]);
  }
  if (m.sector === 'Equities') {
    return pick([
      ['asset', '52W Z', 0.25],
      ['asset', '4W flow', 0.2],
      ['dealer', '52W Z', -0.2],
      ['dealer', '4W flow', -0.15],
      ['other', '52W Z', 0.2],
    ]);
  }
  return pick([
    ['lev', '4W flow', -0.3],
    ['lev', '52W Z', -0.2],
    ['dealer', '52W Z', 0.2],
    ['asset', '4W flow', 0.15],
    ['other', '3Y Z', -0.15],
  ]);
}

const GAP_BREAK_MS = 60 * 86_400_000; // treat >60-day hiatus (e.g. RTY ICE gap) as a fresh segment

/** Split indices into contiguous runs separated by report gaps > 60 days. */
function segmentStarts(dates: string[]): number[] {
  const segStart = Array<number>(dates.length).fill(0);
  let cur = 0;
  for (let i = 1; i < dates.length; i++) {
    if (Date.parse(`${dates[i]}T00:00:00Z`) - Date.parse(`${dates[i - 1]}T00:00:00Z`) > GAP_BREAK_MS) {
      cur = i;
    }
    segStart[i] = cur;
  }
  return segStart;
}

function rollingZSeries(
  series: (number | null)[],
  segStart: number[],
  window: number,
  minLen = Math.min(52, window)
): (number | null)[] {
  return series.map((v, i) => {
    if (v === null) return null;
    const start = Math.max(segStart[i], i + 1 - window);
    const w = series.slice(start, i + 1).filter((x): x is number => x !== null);
    if (w.length < minLen) return null;
    const mean = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / (w.length - 1));
    return sd > 0 ? (v - mean) / sd : 0;
  });
}

function rollingFlowZ(series: number[], segStart: number[], lag = 4, window = 104): (number | null)[] {
  const chg = series.map((v, i) => (i - segStart[i] >= lag ? v - series[i - lag] : null));
  return rollingZSeries(chg, segStart, window, 39);
}

/**
 * Causal Zero-Lag EMA (ZLEMA: EMA of lead-compensated 2*x[t] - x[t-lag]).
 * Cuts turn lag from 5w (10W SuperSmoother) down to 1–2w while lifting 13W spread.
 * Resets cleanly across multi-month data hiatuses.
 */
function zlema(series: (number | null)[], segStart: number[], period = 4): (number | null)[] {
  const lag = Math.max(1, Math.floor((period - 1) / 2));
  const alpha = 2 / (period + 1);
  const out: (number | null)[] = Array(series.length).fill(null);
  let prev: number | null = null;

  for (let i = 0; i < series.length; i++) {
    if (i > 0 && segStart[i] !== segStart[i - 1]) prev = null;
    const v = series[i];
    if (v === null) continue;
    const lagged = i - segStart[i] >= lag && series[i - lag] !== null ? series[i - lag]! : v;
    const deLagged = 2 * v - lagged;
    prev = prev === null ? deLagged : alpha * deLagged + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function classifyComposite(val: number, delta4: number | null): CompositePhase {
  if (val <= -50) return 'Accumulation';
  if (val >= 50) return 'Distribution';
  if (delta4 !== null) {
    if (val >= 15 && delta4 <= -12) return 'Unwind';
    if (val < 15 && delta4 <= -12) return 'Sell-off';
    if (val > -50 && val < 50 && delta4 >= 10) return 'Markup';
  }
  return 'Equilibrium';
}

/**
 * Zero-Lag multi-participant Market Cycle Oscillator (−100 to +100).
 * Combines empirically validated participant level & 4W flow signals with
 * a causal 4-week Zero-Lag EMA (1–2w turn lag, zero look-ahead).
 */
export function compositeOscillator(m: Market): CompositePoint[] {
  const weights = compositeWeights(m);
  const n = m.rows.length;
  const segStart = segmentStarts(m.rows.map((r) => r.d));
  const rawZ: (number | null)[] = Array(n).fill(0);

  const pctCache = new Map<string, number[]>();
  const getPct = (key: string) => {
    let arr = pctCache.get(key);
    if (!arr) {
      arr = m.rows.map((r) => netPctOI(r, key));
      pctCache.set(key, arr);
    }
    return arr;
  };

  for (const { key, metric, weight } of weights) {
    const s = getPct(key);
    const feat =
      metric === '52W Z'
        ? rollingZSeries(s, segStart, 52, 52)
        : metric === '3Y Z'
        ? rollingZSeries(s, segStart, 156, 52)
        : rollingFlowZ(s, segStart, 4, 104);
    for (let i = 0; i < n; i++) {
      if (feat[i] === null || rawZ[i] === null) rawZ[i] = null;
      else rawZ[i] = rawZ[i]! + weight * feat[i]!;
    }
  }

  const fastZ = zlema(rawZ, segStart, 4);
  const scale = m.sector === 'Equities' ? 1.35 : m.report === 'disagg' ? 1.15 : 1.2;
  const vals = fastZ.map((z) => (z === null ? null : Math.round(Math.tanh(z / scale) * 1000) / 10));

  return vals.map((val, i) => {
    if (val === null) return { val: null, delta4: null, phase: null };
    const prev4 = i - segStart[i] >= 4 ? vals[i - 4] : null;
    const delta4 = prev4 === null ? null : Math.round((val - prev4) * 10) / 10;
    return {
      val,
      delta4,
      phase: classifyComposite(val, delta4),
    };
  });
}

/**
 * Full 3-model institutional analytics per week for a market:
 * 1) Capital-Flow 4-State Fuel Regime + 4W ZLEMA Cycle Oscillator
 * 2) Unsmoothed Gross Long vs. Gross Short %OI + Hedger Net %OI
 * 3) Kang-Rouwenhorst-Tang Split: Slow Structural Tailwind Z + Fast 4W Effort-vs-Result Divergence
 */
export function buildMarketStructure(m: Market, prices: Map<string, number>): MarketStructurePoint[] {
  const n = m.rows.length;
  const dates = m.rows.map((r) => r.d);
  const segStart = segmentStarts(dates);
  const comp = compositeOscillator(m);

  const primary = primary52WGroup(m);
  const hedger = hedgerGroup(m);
  const primaryNet = m.rows.map((r) => netPctOI(r, primary.key));
  const hedgerNet = m.rows.map((r) => netPctOI(r, hedger.key));
  const gLPct = m.rows.map((r) => grossLongPctOI(r, primary.key));
  const gSPct = m.rows.map((r) => grossShortPctOI(r, primary.key));

  const gLZ = rollingZSeries(gLPct, segStart, 156, 52);
  const gSZ = rollingZSeries(gSPct, segStart, 156, 52);
  const hedger2YZ = rollingZSeries(hedgerNet, segStart, 104, 52);

  // KRT Slow Structural Tailwind (signed so positive = bullish tailwind, negative = bearish headwind)
  const sfMeta = structuralFactorMeta(m);
  const structKey =
    m.report === 'disagg' ? 'prod' : m.sector === 'Rates' ? 'other' : 'dealer';
  const structRawZ = rollingZSeries(
    m.rows.map((r) => netPctOI(r, structKey)),
    segStart,
    sfMeta.window === '3Y' ? 156 : 52,
    52
  );

  // Fast 4W Effort-vs-Result Divergence = 4W Primary Flow Z - 4W Log Price Return Z
  const flow4Z = rollingFlowZ(primaryNet, segStart, 4, 104);
  const priceArr = dates.map((d) => prices.get(d) ?? null);
  const ret4 = priceArr.map((p, i) =>
    i - segStart[i] >= 4 && p !== null && priceArr[i - 4] !== null && priceArr[i - 4]! > 0
      ? Math.log(p / priceArr[i - 4]!)
      : null
  );
  const ret4Z = rollingZSeries(ret4, segStart, 104, 39);

  return m.rows.map((r, i) => {
    const [gl, gs] = pair(r, primary.key);
    const has4 = i - segStart[i] >= 4;
    const oiChg4Pct =
      has4 && m.rows[i - 4].oi > 0 ? Math.round(((r.oi - m.rows[i - 4].oi) / m.rows[i - 4].oi) * 1000) / 10 : null;

    // 4-State Futures Fuel Regime (Price 4W x OI 4W x Gross Longs/Shorts 4W, 0w smoothing lag)
    let fuel: FuelRegime = 'Balanced';
    if (has4) {
      const [prevGl, prevGs] = pair(m.rows[i - 4], primary.key);
      const dGL = gl - prevGl;
      const dGS = gs - prevGs;
      const dOI = r.oi - m.rows[i - 4].oi;
      const dp = ret4[i];
      if (dp !== null) {
        if (dp > 0.01 && dOI > 0 && dGL > 0) fuel = 'Fresh Longs';
        else if (dp < -0.01 && dOI > 0 && dGS > 0) fuel = 'Short Squeeze Fuel';
        else if (dp > 0.01 && dOI < 0 && dGS < 0) {
          fuel = hedger2YZ[i] !== null && hedger2YZ[i]! < -1 ? 'Blow-off Risk' : 'Short Covering';
        } else if (dp < -0.01 && dOI < 0 && dGL < 0) fuel = 'Long Flush';
      } else {
        // Price unavailable fallback using OI + Gross L/S alone
        if (dOI > 0 && dGL > 0 && dGL > dGS) fuel = 'Fresh Longs';
        else if (dOI > 0 && dGS > 0 && dGS > dGL) fuel = 'Short Squeeze Fuel';
        else if (dOI < 0 && dGS < 0 && Math.abs(dGS) > Math.abs(dGL)) fuel = 'Short Covering';
        else if (dOI < 0 && dGL < 0 && Math.abs(dGL) > Math.abs(dGS)) fuel = 'Long Flush';
      }
    }

    const krtStructZ =
      structRawZ[i] === null ? null : Math.round(sfMeta.sign * structRawZ[i]! * 100) / 100;
    const effortDivZ =
      flow4Z[i] !== null && ret4Z[i] !== null ? Math.round((flow4Z[i]! - ret4Z[i]!) * 100) / 100 : null;

    return {
      osc: comp[i].val,
      oscDelta4: comp[i].delta4,
      oscPhase: comp[i].phase,
      fuel,
      oiChg4Pct,
      grossLongPct: Math.round(gLPct[i] * 10) / 10,
      grossShortPct: Math.round(gSPct[i] * 10) / 10,
      grossLong: gl,
      grossShort: gs,
      lsRatio: gs > 0 ? Math.round((gl / gs) * 100) / 100 : null,
      hedgerNetPct: Math.round(hedgerNet[i] * 10) / 10,
      grossLongZ: gLZ[i] === null ? null : Math.round(gLZ[i]! * 10) / 10,
      grossShortZ: gSZ[i] === null ? null : Math.round(gSZ[i]! * 10) / 10,
      krtStructZ,
      effortDivZ,
    };
  });
}

// ─── Signals ─────────────────────────────────────────────────────────────────

export interface Summary {
  market: Market;
  date: string;
  specLabel: string;
  specNet: number;
  specPct: number; // % of OI
  specChgPct: number; // WoW change, pp of OI
  specIndex: number; // 3Y COT index of primary asset-class participant
  specIndex26: number;
  specZ: number;
  hedgerIndex: number;
  osc: number; // Research-backed Market Cycle Oscillator (−100 to +100)
  oscDelta4: number | null; // 4-week cycle velocity
  oscPhase: CompositePhase;
  signal: Signal;
  divergence: boolean; // primary crowd and hedgers at opposite extremes (disabled on Rates)
  oi: number;
  oiChg: number; // % WoW
}

export function summarize(m: Market): Summary {
  const primary = primary52WGroup(m);
  const hedger = hedgerGroup(m);
  const primarySeries = m.rows.map((r) => netPctOI(r, primary.key));
  const hedgerSeries = m.rows.map((r) => netPctOI(r, hedger.key));
  const last = m.rows[m.rows.length - 1];
  const prev = m.rows[m.rows.length - 2];
  const specIndex = cotIndex(primarySeries);
  const hedgerIndex = cotIndex(hedgerSeries);
  const comp = compositeOscillator(m);
  const lastComp = comp[comp.length - 1];
  const oscVal = lastComp.val ?? 0;
  const oscPhase = lastComp.phase ?? 'Equilibrium';
  // Unified crowding signal derived directly from the denoised multi-participant Cycle Oscillator.
  const signal: Signal =
    oscPhase === 'Distribution' ? 'Crowded long' : oscPhase === 'Accumulation' ? 'Crowded short' : 'Neutral';
  return {
    market: m,
    date: last.d,
    specLabel: primary.label,
    specNet: net(last, primary.key),
    specPct: primarySeries[primarySeries.length - 1],
    specChgPct: primarySeries[primarySeries.length - 1] - primarySeries[primarySeries.length - 2],
    specIndex,
    specIndex26: cotIndex(primarySeries, 26),
    specZ: zScore(primarySeries),
    hedgerIndex,
    osc: oscVal,
    oscDelta4: lastComp.delta4,
    oscPhase,
    signal,
    divergence:
      m.sector !== 'Rates' && ((specIndex >= 80 && hedgerIndex <= 20) || (specIndex <= 20 && hedgerIndex >= 80)),
    oi: last.oi,
    oiChg: prev.oi > 0 ? ((last.oi - prev.oi) / prev.oi) * 100 : 0,
  };
}

/** Context a reader needs before interpreting a market's positioning. */
export const CAVEATS: Record<string, string> = {
  ZT: 'Leveraged-fund shorts in Treasuries are dominated by the cash–futures basis trade (long bonds, short futures), not directional bearish bets. Read asset-manager longs as the mirror image.',
  ZN: 'Leveraged-fund shorts in Treasuries are dominated by the cash–futures basis trade (long bonds, short futures), not directional bearish bets. Read asset-manager longs as the mirror image.',
  ZB: 'Leveraged-fund shorts in Treasuries are dominated by the cash–futures basis trade (long bonds, short futures), not directional bearish bets.',
  DX: 'The Dollar Index moves inversely to the other currency futures: a crowded long here is a crowded short in EUR, JPY, etc. Open interest is small; prefer the individual currency contracts.',
  ES: 'Dealer shorts largely offset asset-manager longs (index replication, swaps). Leveraged-fund positioning includes relative-value and dividend trades, so equity readings are noisier than in commodities.',
  NQ: 'Equity index COT data includes hedges against cash portfolios; extremes are less reliable as standalone signals than in commodities.',
  RTY: 'CME Russell 2000 history runs Jun 2006 – Sep 2008 and resumes Aug 2017 after the contract returned from ICE to CME. Filters reset cleanly across the 2008–2017 hiatus.',
  YM: 'Small open interest; positioning can swing on a handful of large traders.',
};

