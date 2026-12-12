/** Continuous futures (or index) Yahoo Finance symbols for each COT market ID. */
export const PRICE_SYMBOLS: Record<string, string> = {
  ES: 'ES=F',
  NQ: 'NQ=F',
  RTY: 'RTY=F',
  YM: 'YM=F',
  ZT: 'ZT=F',
  ZN: 'ZN=F',
  ZB: 'ZB=F',
  '6E': '6E=F',
  '6J': '6J=F',
  '6B': '6B=F',
  '6A': '6A=F',
  '6C': '6C=F',
  '6S': '6S=F',
  DX: 'DX-Y.NYB',
  CL: 'CL=F',
  RB: 'RB=F',
  HO: 'HO=F',
  NG: 'NG=F',
  GC: 'GC=F',
  SI: 'SI=F',
  HG: 'HG=F',
  PL: 'PL=F',
  ZC: 'ZC=F',
  ZS: 'ZS=F',
  ZW: 'ZW=F',
  SB: 'SB=F',
  KC: 'KC=F',
  CT: 'TT=F',
};

const DAY_MS = 86_400_000;

/**
 * Fetch weekly close prices from Yahoo Finance and align each CFTC report date
 * (Tuesday) to the nearest weekly bar within ±6 days. Returns an empty map if
 * unavailable so charts gracefully omit the price overlay.
 */
export async function getPrices(id: string, dates: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const sym = PRICE_SYMBOLS[id];
  if (!sym || dates.length === 0) return out;

  try {
    const firstMs = Date.parse(`${dates[0]}T00:00:00Z`);
    const period1 = Math.floor((firstMs - 7 * DAY_MS) / 1000);
    const period2 = Math.floor(Date.now() / 1000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      sym
    )}?period1=${period1}&period2=${period2}&interval=1wk`;

    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return out;

    const json = await res.json();
    const result = json?.chart?.result?.[0];
    const ts: number[] = result?.timestamp ?? [];
    const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];

    const bars: { ms: number; price: number }[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (typeof c === 'number' && Number.isFinite(c)) {
        bars.push({ ms: ts[i] * 1000, price: c });
      }
    }
    if (bars.length < 2) return out;

    // Two-pointer alignment: match each sorted COT Tuesday to nearest weekly bar within 6 days.
    let j = 0;
    const maxGap = 6 * DAY_MS;
    for (const d of dates) {
      const target = Date.parse(`${d}T00:00:00Z`);
      while (j + 1 < bars.length && Math.abs(bars[j + 1].ms - target) <= Math.abs(bars[j].ms - target)) {
        j++;
      }
      if (Math.abs(bars[j].ms - target) <= maxGap) {
        out.set(d, bars[j].price);
      }
    }
    return out;
  } catch (e) {
    console.error(`Price fetch failed for ${id} (${sym})`, e);
    return out;
  }
}
