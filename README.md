# COT Positioning Terminal

Institutional Commitments of Traders (COT) market-cycle dashboard for 28 liquid futures across Equities, Rates, FX, Energy, Metals, Grains, and Softs.

**Live:** https://cot-kt26.vercel.app

## What it shows

- **Terminal Overview:** asset-class regime strip, sector heat cards, and sortable table of all 28 futures with Net % OI, 1W flow, 3Y & 26W COT Index, 3Y Z-score, and the zero-lag **4W ZLEMA** positioning model (−100 Accumulation to +100 Distribution).
- **Market Pages (`/m/[id]`):** three separate interactive charts per asset — (1) Capital-Flow Structure & Zero-Lag 4W ZLEMA (plus Algos & Insiders overlays on `ES`, `NQ`, `RTY`, `YM`), (2) unsmoothed Gross Long vs. Gross Short + Hedger Net, and (3) Kang–Rouwenhorst–Tang Effort-vs-Result Divergence + Structural Tailwind — each with continuous futures price overlay, pinch/scroll zoom, and independent vertical price-axis scaling.
- **Methodology (`/methodology`):** participant definitions, empirical weights, filter design, and caveats.

## Data

- `data/cot.json` is built by `scripts/fetch-cot.mjs` from the [CFTC Public Reporting API](https://publicreporting.cftc.gov) (futures-only TFF and Disaggregated reports since June 2006). Every request also checks the CFTC API for newer releases (`lib/cot.ts`).
- `data/insiders.json` stores weekly SEC EDGAR Form 4 open-market purchase/sale counts since June 2006, refreshed weekly by `scripts/fetch-insiders.mjs`.
- `.github/workflows/refresh-data.yml` runs every Saturday and Monday UTC to commit new weekly reports.

## Develop

```bash
npm install
node scripts/fetch-cot.mjs      # optional: refresh CFTC history
node scripts/fetch-insiders.mjs # optional: refresh SEC Form 4 weeks
npm run dev
```

Next.js 14, TypeScript, Tailwind CSS, Recharts. Not investment advice.
