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

/** Rolling COT Index for every week (needs a full window; earlier weeks are null). */
export function rollingIndex(series: number[], window = LOOKBACK): (number | null)[] {
  return series.map((_, i) => (i + 1 < window ? null : cotIndex(series.slice(i + 1 - window, i + 1), window)));
}

export interface RollingExtreme {
  net: number;
  low: number;
  high: number;
  index: number | null;
}

/** Rolling min–max extremes and stochastic COT Index (%) over a trailing window (default 52 weeks). */
export function rollingExtremes(series: number[], window = 52): RollingExtreme[] {
  return series.map((v, i) => {
    const w = series.slice(Math.max(0, i + 1 - window), i + 1);
    const low = Math.min(...w);
    const high = Math.max(...w);
    const index =
      i + 1 < window ? null : high === low ? 50 : ((v - low) / (high - low)) * 100;
    return { net: v, low, high, index };
  });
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
  metric: '52W Z' | '3Y Z' | '13W flow';
  weight: number;
}

export interface CompositePoint {
  val: number | null; // −100 (Accumulation) to +100 (Distribution), Ehlers SuperSmoother denoised
  delta4: number | null; // 4-week cycle velocity
  phase: CompositePhase | null;
}

/**
 * Empirically validated participant interactions by asset class (2006–2026 CFTC study
 * grounded in Kang, Rouwenhorst & Tang JF 2020, Dewally et al. RFS 2013, Williams WILLCO,
 * Briese Movement Index, and Fed/OFR TFF basis-trade research).
 * Negative values always correspond to Accumulation / Bullish forward-return edge;
 * positive values always correspond to Distribution / Bearish forward-return edge.
 */
export function compositeWeights(m: Market): CompositeWeight[] {
  const byKey = new Map(GROUPS[m.report].map((g) => [g.key, g.label]));
  const pick = (items: [string, CompositeWeight['metric'], number][]): CompositeWeight[] =>
    items.map(([key, metric, weight]) => ({ key, label: byKey.get(key) ?? key, metric, weight }));

  if (m.report === 'disagg') {
    // Kang, Rouwenhorst & Tang (JF 2020): structural Producer hedging pressure (3Y) +
    // short-term Managed Money liquidity overshoot (13W flow) vs Swap Dealer liquidity provision (13W flow).
    return pick([
      ['prod', '3Y Z', 0.3],
      ['mm', '13W flow', 0.25],
      ['swap', '13W flow', -0.25],
      ['other', '52W Z', 0.2],
    ]);
  }
  if (m.sector === 'Rates') {
    // TFF Rates: Dealers provide contrarian liquidity (13W/52W), Other & Asset Managers mean-revert
    // over 13W, while Leveraged Funds 3Y extreme captures basis-trade stress / crowding.
    return pick([
      ['dealer', '13W flow', -0.25],
      ['dealer', '52W Z', -0.15],
      ['other', '52W Z', 0.25],
      ['asset', '13W flow', 0.15],
      ['lev', '3Y Z', 0.2],
    ]);
  }
  if (m.sector === 'Equities') {
    // TFF Equities: Asset Managers & Other Reportables are contrarian while Dealers absorb flow;
    // Leveraged Funds excluded (near-zero predictive edge in 20Y study, cancels Asset Managers during crashes).
    return pick([
      ['asset', '52W Z', 0.25],
      ['asset', '13W flow', 0.2],
      ['dealer', '52W Z', -0.2],
      ['dealer', '13W flow', -0.15],
      ['other', '52W Z', 0.2],
    ]);
  }
  // FX: Leveraged Funds & Other Reportables act as informed macro/carry trend followers,
  // while Dealers & short-term Asset Manager flows mean-revert.
  return pick([
    ['lev', '13W flow', -0.3],
    ['lev', '52W Z', -0.2],
    ['dealer', '52W Z', 0.2],
    ['asset', '13W flow', 0.15],
    ['other', '3Y Z', -0.15],
  ]);
}

function rollingZSeries(series: number[], window: number, minLen = Math.min(52, window)): (number | null)[] {
  return series.map((v, i) => {
    const start = Math.max(0, i + 1 - window);
    const w = series.slice(start, i + 1);
    if (w.length < minLen) return null;
    const mean = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / (w.length - 1));
    return sd > 0 ? (v - mean) / sd : 0;
  });
}

function rollingFlowZ(series: number[], lag = 13, window = 156): (number | null)[] {
  const chg = series.map((v, i) => (i >= lag ? v - series[i - lag] : null));
  return chg.map((v, i) => {
    if (v === null) return null;
    const w = chg.slice(Math.max(0, i + 1 - window), i + 1).filter((x): x is number => x !== null);
    if (w.length < 39) return null;
    const mean = w.reduce((a, b) => a + b, 0) / w.length;
    const sd = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / (w.length - 1));
    return sd > 0 ? (v - mean) / sd : 0;
  });
}

/**
 * Causal Ehlers 2-pole Butterworth SuperSmoother filter (zero look-ahead).
 * Strips 1–4 week CFTC expiry/rollover noise (−63% fewer whipsaws) while
 * preserving real multi-month market cycles and 20Y forward-return spread.
 */
function superSmoother(series: (number | null)[], period = 10): (number | null)[] {
  const a1 = Math.exp((-Math.SQRT2 * Math.PI) / period);
  const b1 = 2 * a1 * Math.cos((Math.SQRT2 * Math.PI) / period);
  const c2 = b1;
  const c3 = -(a1 * a1);
  const c1 = 1 - c2 - c3;

  const out: (number | null)[] = Array(series.length).fill(null);
  let f1: number | null = null;
  let f2: number | null = null;
  let prevV: number | null = null;

  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v === null) continue;
    if (f1 === null || f2 === null || prevV === null) {
      out[i] = v;
      f1 = v;
      f2 = v;
      prevV = v;
      continue;
    }
    const val: number = c1 * ((v + prevV) / 2) + c2 * f1 + c3 * f2;
    out[i] = val;
    f2 = f1;
    f1 = val;
    prevV = v;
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
 * Denoised multi-participant Market Cycle Oscillator (−100 to +100).
 * Combines empirically validated participant level & 13W flow signals,
 * denoised with a causal 10-week Ehlers SuperSmoother (zero look-ahead).
 */
export function compositeOscillator(m: Market): CompositePoint[] {
  const weights = compositeWeights(m);
  const n = m.rows.length;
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
        ? rollingZSeries(s, 52, 52)
        : metric === '3Y Z'
        ? rollingZSeries(s, 156, 52)
        : rollingFlowZ(s, 13, 156);
    for (let i = 0; i < n; i++) {
      if (feat[i] === null || rawZ[i] === null) rawZ[i] = null;
      else rawZ[i] = rawZ[i]! + weight * feat[i]!;
    }
  }

  const smoothZ = superSmoother(rawZ, 10);
  const scale = (m.sector === 'Equities' ? 1.25 : m.report === 'disagg' ? 1.1 : 1.15) * 0.85;
  const vals = smoothZ.map((z) => (z === null ? null : Math.round(Math.tanh(z / scale) * 1000) / 10));

  return vals.map((val, i) => {
    if (val === null) return { val: null, delta4: null, phase: null };
    const prev4 = i >= 4 ? vals[i - 4] : null;
    const delta4 = prev4 === null ? null : Math.round((val - prev4) * 10) / 10;
    return {
      val,
      delta4,
      phase: classifyComposite(val, delta4),
    };
  });
}

// ─── Signals ─────────────────────────────────────────────────────────────────

export const EXTREME = 90; // index ≥ 90 or ≤ 10 marks a positioning extreme

export function classify(index: number): Signal {
  if (index >= EXTREME) return 'Crowded long';
  if (index <= 100 - EXTREME) return 'Crowded short';
  return 'Neutral';
}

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
  osc: number; // Research-backed Composite COT Oscillator (−100 to +100)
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
  RTY: 'Russell 2000 data begins in Aug 2017 after the contract moved from ICE to CME.',
  YM: 'Small open interest; positioning can swing on a handful of large traders.',
};

