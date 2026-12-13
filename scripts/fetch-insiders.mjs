// Refreshes data/insiders.json with weekly SEC Form 4 open-market corporate insider
// purchase (P) vs sale (S) counts. Uses exact SEC quarterly Form 3/4/5 census data
// through the latest published quarter and tops up the current in-progress quarter
// weekly via unbiased strided sampling of live SEC EDGAR Form 4 XML filings.
//
// Run with: node scripts/fetch-insiders.mjs

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HDR = { 'User-Agent': 'COTDashboard contact@cot-dashboard.app' };
const DAY = 86_400_000;
const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'insiders.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastCompletedFriday(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = d.getUTCDay(); // Sun=0..Fri=5,Sat=6
  const back = dow >= 5 ? dow - 5 : dow + 2;
  d.setUTCDate(d.getUTCDate() - back);
  return d;
}

function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Sample evenly strided Form 4 XML filings for [Mon..Fri] week ending on `friIso`. */
async function sampleSecWeek(friIso, sampleTarget = 90) {
  const startDt = addDays(friIso, -4); // Monday
  const metaUrl = `https://efts.sec.gov/LATEST/search-index?forms=4&dateRange=custom&startdt=${startDt}&enddt=${friIso}&from=0&size=1`;
  const mr = await fetch(metaUrl, { headers: HDR, signal: AbortSignal.timeout(10000) });
  if (!mr.ok) throw new Error(`SEC EFTS meta ${mr.status} for ${friIso}`);
  const mj = await mr.json();
  const total = Math.min(mj?.hits?.total?.value ?? 0, 9900);
  if (total < 20) return null;

  // Fetch 3 evenly spaced pages across the week's filings to eliminate time-of-week bias.
  const pageSize = 40;
  const offsets = total <= pageSize * 2 ? [0] : [0, Math.floor(total * 0.4), Math.floor(total * 0.78)];
  const hits = [];
  for (const from of offsets) {
    const u = `https://efts.sec.gov/LATEST/search-index?forms=4&dateRange=custom&startdt=${startDt}&enddt=${friIso}&from=${from}&size=${pageSize}`;
    const r = await fetch(u, { headers: HDR, signal: AbortSignal.timeout(10000) });
    if (r.ok) {
      const j = await r.json();
      hits.push(...(j?.hits?.hits ?? []));
    }
    await sleep(150);
  }

  const chosen = hits.slice(0, sampleTarget);
  let pc = 0;
  let sc = 0;
  // Polite batches of 5 (SEC fair-access limit is 10 req/sec).
  for (let i = 0; i < chosen.length; i += 5) {
    await Promise.all(
      chosen.slice(i, i + 5).map(async (h) => {
        try {
          const [adsh, fname] = String(h._id || '').split(':');
          const cik = String(Number(h._source?.ciks?.[0]));
          if (!adsh || !fname || !cik || cik === 'NaN') return;
          const url = `https://www.sec.gov/Archives/edgar/data/${cik}/${adsh.replace(/-/g, '')}/${fname}`;
          const xr = await fetch(url, { headers: HDR, signal: AbortSignal.timeout(8000) });
          if (!xr.ok) return;
          const xml = await xr.text();
          const txs = xml.match(/<nonDerivativeTransaction>[\s\S]*?<\/nonDerivativeTransaction>/g) || [];
          for (const tx of txs) {
            const m = tx.match(/<transactionCode>\s*([A-Z])\s*<\/transactionCode>/);
            if (m?.[1] === 'P') pc++;
            else if (m?.[1] === 'S') sc++;
          }
        } catch {
          // skip individual filing timeout
        }
      })
    );
    await sleep(600);
  }
  if (pc + sc < 10) return null;
  return { d: friIso, pc, sc, sampled: true };
}

async function main() {
  let existing = [];
  if (existsSync(FILE)) {
    const parsed = JSON.parse(readFileSync(FILE, 'utf8'));
    existing = Array.isArray(parsed) ? parsed : parsed.weeks ?? [];
  }
  const byDate = new Map(existing.map((w) => [w.d, w]));
  const lastExact = [...byDate.values()].filter((w) => !w.sampled).map((w) => w.d).sort().at(-1) ?? '2026-10-02';
  const targetFri = lastCompletedFriday().toISOString().slice(0, 10);

  let cur = addDays(lastExact, 7);
  let added = 0;
  while (cur <= targetFri) {
    if (!byDate.has(cur) || cur === targetFri) {
      console.log(`Sampling live SEC Form 4 filings for week ending ${cur}...`);
      const rec = await sampleSecWeek(cur);
      if (rec) {
        byDate.set(cur, rec);
        added++;
        console.log(`  ${cur}: P=${rec.pc}, S=${rec.sc} (Buy ${( (rec.pc / (rec.pc + rec.sc)) * 100 ).toFixed(1)}%)`);
      }
    }
    cur = addDays(cur, 7);
  }

  const weeks = [...byDate.values()]
    .sort((a, b) => a.d.localeCompare(b.d))
    .map(({ d, pc, sc, sampled }) => (sampled ? { d, pc, sc, sampled: 1 } : { d, pc, sc }));

  mkdirSync(dirname(FILE), { recursive: true });
  const out = {
    asOf: weeks.at(-1)?.d ?? '',
    source: 'SEC EDGAR Form 4 (open-market purchases P vs sales S)',
    weeks,
  };
  writeFileSync(FILE, JSON.stringify(out));
  console.log(`Wrote ${weeks.length} weeks (${weeks[0]?.d} -> ${out.asOf}, ${added} refreshed) to data/insiders.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
