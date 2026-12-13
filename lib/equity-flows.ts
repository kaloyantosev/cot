import rawInsiders from '@/data/insiders.json';

export const EQUITY_INDEX_IDS = new Set(['ES', 'NQ', 'RTY', 'YM']);

const INDEX_YAHOO: Record<string, { idx: string; vol: string }> = {
  ES: { idx: '^GSPC', vol: '^VIX' },
  NQ: { idx: '^NDX', vol: '^VXN' },
  RTY: { idx: '^RUT', vol: '^VIX' },
  YM: { idx: '^DJI', vol: '^VIX' },
};

interface InsiderWeek {
  d: string; // Friday filing week-end
  pc: number; // open-market Form 4 purchases (P)
  sc: number; // open-market Form 4 sales (S)
}

interface InsiderDataset {
  asOf: string;
  source: string;
  weeks: InsiderWeek[];
}

export interface EquityFlowPoint {
  algo: number | null; // −100 (Algos dumped/short) to +100 (Algos maxed long)
  insider: number | null; // −100 (Insiders heavily buying/accumulating) to +100 (Insiders selling/distributing)
  ctaPct: number | null; // CTA trend stance (−100% to +100%)
  volAlloc: number | null; // Vol-Control target equity allocation (0% to 150%)
  insiderBuyPct: number | null; // SEC Form 4 open-market buy ratio (%)
  dixPct: number | null; // SqueezeMetrics Dark-Pool Index (%)
}

const DAY_MS = 86_400_000;

async function fetchYahooDaily(sym: string, startIso: string): Promise<{ d: string; c: number }[]> {
  try {
    const p1 = Math.floor((Date.parse(`${startIso}T00:00:00Z`) - 320 * DAY_MS) / 1000);
    const p2 = Math.floor(Date.now() / 1000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      sym
    )}?period1=${p1}&period2=${p2}&interval=1d`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return [];
    const j = await res.json();
    const r = j?.chart?.result?.[0];
    const ts: number[] = r?.timestamp ?? [];
    const cl: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
    const out: { d: string; c: number }[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = cl[i];
      if (typeof c === 'number' && Number.isFinite(c)) {
        out.push({ d: new Date(ts[i] * 1000).toISOString().slice(0, 10), c });
      }
    }
    return out;
  } catch (e) {
    console.error(`Yahoo daily fetch failed for ${sym}`, e);
    return [];
  }
}

async function fetchDIX(): Promise<Map<string, { dix: number; gex: number }>> {
  const map = new Map<string, { dix: number; gex: number }>();
  try {
    const res = await fetch('https://squeezemetrics.com/monitor/static/DIX.csv', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return map;
    const lines = (await res.text()).trim().split(/\r?\n/).slice(1);
    for (const line of lines) {
      const [d, , dix, gex] = line.split(',');
      const dv = Number(dix);
      const gv = Number(gex);
      if (d && Number.isFinite(dv) && Number.isFinite(gv)) {
        map.set(d, { dix: dv, gex: gv });
      }
    }
  } catch (e) {
    console.error('SqueezeMetrics DIX fetch failed', e);
  }
  return map;
}

function sma(arr: number[], idx: number, n: number): number | null {
  if (idx + 1 < n) return null;
  let s = 0;
  for (let i = idx + 1 - n; i <= idx; i++) s += arr[i];
  return s / n;
}

function realizedVol(closes: number[], idx: number, n: number): number | null {
  if (idx < n) return null;
  let sum = 0;
  const rets: number[] = [];
  for (let i = idx - n + 1; i <= idx; i++) {
    const r = Math.log(closes[i] / closes[i - 1]);
    rets.push(r);
    sum += r;
  }
  const mean = sum / rets.length;
  let sq = 0;
  for (const r of rets) sq += (r - mean) ** 2;
  return Math.sqrt((sq / (rets.length - 1)) * 252);
}

const GAP_BREAK_MS = 60 * DAY_MS;

function segmentStarts(dates: string[]): number[] {
  const seg = Array<number>(dates.length).fill(0);
  let cur = 0;
  for (let i = 1; i < dates.length; i++) {
    if (Date.parse(`${dates[i]}T00:00:00Z`) - Date.parse(`${dates[i - 1]}T00:00:00Z`) > GAP_BREAK_MS) cur = i;
    seg[i] = cur;
  }
  return seg;
}

function zRoll(
  arr: (number | null)[],
  segStart: number[],
  window: number,
  minLen = Math.min(52, window)
): (number | null)[] {
  return arr.map((v, i) => {
    if (v === null) return null;
    const s = arr.slice(Math.max(segStart[i], i + 1 - window), i + 1).filter((x): x is number => x !== null);
    if (s.length < minLen) return null;
    const m = s.reduce((a, b) => a + b, 0) / s.length;
    const sd = Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / (s.length - 1));
    return sd > 0 ? (v - m) / sd : 0;
  });
}

function superSmoother(arr: (number | null)[], segStart: number[], period: number): (number | null)[] {
  const a1 = Math.exp((-Math.SQRT2 * Math.PI) / period);
  const b1 = 2 * a1 * Math.cos((Math.SQRT2 * Math.PI) / period);
  const c2 = b1;
  const c3 = -(a1 * a1);
  const c1 = 1 - c2 - c3;
  const out: (number | null)[] = Array(arr.length).fill(null);
  let f1: number | null = null;
  let f2: number | null = null;
  let prev: number | null = null;
  for (let i = 0; i < arr.length; i++) {
    if (i > 0 && segStart[i] !== segStart[i - 1]) {
      f1 = null;
      f2 = null;
      prev = null;
    }
    const v = arr[i];
    if (v === null) continue;
    if (f1 === null || f2 === null || prev === null) {
      out[i] = v;
      f1 = v;
      f2 = v;
      prev = v;
      continue;
    }
    const val: number = c1 * ((v + prev) / 2) + c2 * f1 + c3 * f2;
    out[i] = val;
    f2 = f1;
    f1 = val;
    prev = v;
  }
  return out;
}

/**
 * Computes weekly end-of-week Algos (CTA TSMOM + Vol-Control + Dealer Gamma GEX)
 * and Insiders (SEC Form 4 Open-Market Buy Ratio + SqueezeMetrics Dark-Pool DIX)
 * oscillators for Equity Indices (ES, NQ, RTY, YM), aligned to each COT report week.
 * Both share the −100 (Accumulation / Bullish edge) to +100 (Distribution / Bearish risk) scale.
 */
export async function getEquityFlows(id: string, cotDates: string[]): Promise<Map<string, EquityFlowPoint>> {
  const out = new Map<string, EquityFlowPoint>();
  const cfg = INDEX_YAHOO[id];
  if (!cfg || cotDates.length === 0) return out;

  const [idxDaily, volDaily, dixMap] = await Promise.all([
    fetchYahooDaily(cfg.idx, cotDates[0]),
    fetchYahooDaily(cfg.vol, cotDates[0]),
    fetchDIX(),
  ]);

  const volMap = new Map(volDaily.map((x) => [x.d, x.c]));
  const insiderData = rawInsiders as unknown as InsiderDataset;
  const secWeeks = (insiderData.weeks ?? []).map((w) => ({
    ms: Date.parse(`${w.d}T00:00:00Z`),
    ratio: w.pc + w.sc > 0 ? w.pc / (w.pc + w.sc) : null,
  }));

  // Pre-build daily close array for fast SMA & realized volatility lookups.
  const closes = idxDaily.map((x) => x.c);
  const dailyMs = idxDaily.map((x) => Date.parse(`${x.d}T00:00:00Z`));

  let di = 0;
  let si = 0;
  const ctaArr: (number | null)[] = [];
  const volCtrlArr: (number | null)[] = [];
  const gexArr: (number | null)[] = [];
  const dixArr: (number | null)[] = [];
  const secArr: (number | null)[] = [];

  for (const cotDate of cotDates) {
    // Align to Friday of the CFTC release week (+3 days from Tuesday report date) = end of week!
    const friMs = Date.parse(`${cotDate}T00:00:00Z`) + 3 * DAY_MS;

    // Advance daily index pointer to latest trading day <= Friday (within 6 days).
    while (di + 1 < dailyMs.length && dailyMs[di + 1] <= friMs) di++;
    const hasDaily = dailyMs.length > 0 && Math.abs(friMs - dailyMs[di]) <= 6 * DAY_MS;

    let ctaVal: number | null = null;
    let volCtrlVal: number | null = null;
    let gexVal: number | null = null;
    let dixVal: number | null = null;

    if (hasDaily && di >= 200) {
      const c = closes[di];
      const rv20 = realizedVol(closes, di, 20);
      const rv60 = realizedVol(closes, di, 60);
      const ma20 = sma(closes, di, 20);
      const ma60 = sma(closes, di, 60);
      const ma120 = sma(closes, di, 120);
      const ma200 = sma(closes, di, 200);
      if (rv20 && rv60 && ma20 && ma60 && ma120 && ma200) {
        ctaVal =
          Math.tanh((c / ma20 - 1) / (rv20 * 0.25)) * 0.2 +
          Math.tanh((c / ma60 - 1) / (rv60 * 0.45)) * 0.3 +
          Math.tanh((c / ma120 - 1) / (rv60 * 0.65)) * 0.25 +
          Math.tanh((c / ma200 - 1) / (rv60 * 0.85)) * 0.25;
        const iv = (volMap.get(idxDaily[di].d) ?? rv20 * 100) / 100;
        const effVol = Math.max(rv20, rv60, iv * 0.85, 0.08);
        volCtrlVal = Math.min(1.5, 0.12 / effVol);
      }

      // 5-day average DIX & GEX ending on Friday.
      let dSum = 0,
        dN = 0,
        gSum = 0,
        gN = 0;
      for (let j = Math.max(0, di - 4); j <= di; j++) {
        const dd = dixMap.get(idxDaily[j].d);
        if (dd) {
          dSum += dd.dix;
          dN++;
          gSum += dd.gex;
          gN++;
        }
      }
      if (dN > 0) dixVal = dSum / dN;
      if (gN > 0) gexVal = gSum / gN;
    }

    // Align SEC Form 4 filing week to nearest Friday within ±6 days.
    while (si + 1 < secWeeks.length && Math.abs(secWeeks[si + 1].ms - friMs) <= Math.abs(secWeeks[si].ms - friMs)) {
      si++;
    }
    const secVal =
      secWeeks.length > 0 && Math.abs(secWeeks[si].ms - friMs) <= 6 * DAY_MS ? secWeeks[si].ratio : null;

    ctaArr.push(ctaVal);
    volCtrlArr.push(volCtrlVal);
    gexArr.push(gexVal);
    dixArr.push(dixVal);
    secArr.push(secVal);
  }

  // Algos Oscillator: 55% CTA TSMOM + 35% Vol-Control Z + 10% Dealer Gamma GEX Z (Ehlers 6W SuperSmoother).
  const segStart = segmentStarts(cotDates);
  const volCtrlZ = zRoll(volCtrlArr, segStart, 156, 52);
  const gexZ = zRoll(gexArr, segStart, 52, 26);
  const algoRaw = cotDates.map((_, i) => {
    const cta = ctaArr[i];
    const vc = volCtrlZ[i];
    if (cta === null || vc === null) return null;
    const gx = gexZ[i];
    return gx !== null ? 0.55 * cta * 1.5 + 0.35 * vc + 0.1 * gx : 0.6 * cta * 1.5 + 0.4 * vc;
  });
  const algoSmooth = superSmoother(algoRaw, segStart, 6).map((z) =>
    z === null ? null : Math.round(Math.tanh(z / 1.15) * 1000) / 10
  );

  // Insiders Oscillator: SEC Form 4 Open-Market Buy Ratio (6W SuperSmoother, Lakonishok & Lee)
  // + SqueezeMetrics Dark-Pool DIX (8W SuperSmoother). Inverted so heavy buying = negative (Accumulation),
  // heavy selling = positive (Distribution) — matching COT and Algos on the same −100..+100 bands!
  const secSmooth = superSmoother(secArr, segStart, 6);
  const dixSmooth = superSmoother(dixArr, segStart, 8);
  const form4Weight = id === 'RTY' ? 0.8 : 0.65;
  const dixWeight = 1 - form4Weight;

  const insiderOsc = cotDates.map((_, i) => {
    const s = secSmooth[i];
    const d = dixSmooth[i];
    // Economic neutral anchors from 20-year distributions: Form 4 buy ratio ~27% (sd ~13%), DIX ~43.5% (sd ~3.2%).
    const sScore = s !== null ? -(s - 0.27) / 0.13 : null;
    const dScore = d !== null ? -(d - 0.435) / 0.032 : null;
    let combined: number | null = null;
    if (sScore !== null && dScore !== null) combined = form4Weight * sScore + dixWeight * dScore;
    else if (sScore !== null) combined = sScore;
    else if (dScore !== null) combined = dScore;
    return combined === null ? null : Math.round(Math.tanh(combined / 1.25) * 1000) / 10;
  });

  for (let i = 0; i < cotDates.length; i++) {
    out.set(cotDates[i], {
      algo: algoSmooth[i],
      insider: insiderOsc[i],
      ctaPct: ctaArr[i] === null ? null : Math.round(ctaArr[i]! * 100),
      volAlloc: volCtrlArr[i] === null ? null : Math.round(volCtrlArr[i]! * 100),
      insiderBuyPct: secSmooth[i] === null ? null : Math.round(secSmooth[i]! * 1000) / 10,
      dixPct: dixSmooth[i] === null ? null : Math.round(dixSmooth[i]! * 1000) / 10,
    });
  }

  return out;
}
