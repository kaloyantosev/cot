import type { Metadata } from 'next';
import Link from 'next/link';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { getData, fmtDate, releaseDate } from '@/lib/cot';
import './globals.css';

const sans = Inter({ subsets: ['latin'], variable: '--font-sans' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono' });

export const metadata: Metadata = {
  title: 'COT Positioning Terminal',
  description:
    'Institutional CFTC Commitments of Traders terminal for 28 liquid futures: Zero-Lag 4W ZLEMA + Capital-Flow Fuel, Gross Long vs. Gross Short, Kang-Rouwenhorst-Tang Effort-vs-Result Divergence, plus Equity Index Algos and SEC Form 4 Insiders.',
};

// Render on every request so each refresh reads the latest CFTC report.
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const data = await getData();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen flex flex-col">
        <header className="border-b border-line bg-surface">
          <div className="mx-auto max-w-[1520px] px-4 sm:px-6 h-12 flex items-center justify-between gap-4">
            <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
              <span className="inline-flex items-center justify-center rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-fg">
                COT
              </span>
              <span className="text-sm">Positioning Terminal</span>
            </Link>
            <nav className="flex items-center gap-5 text-xs text-muted">
              <span className="hidden md:inline-flex items-center gap-2 font-mono num">
                <span className="h-1.5 w-1.5 rounded-full bg-up" aria-hidden />
                <span>AS OF {fmtDate(data.asOf)}</span>
                <span className="text-line">|</span>
                <span>REL {fmtDate(releaseDate(data.asOf))}</span>
              </span>
              <Link href="/methodology" className="font-mono uppercase tracking-wider hover:text-fg">
                Methodology
              </Link>
            </nav>
          </div>
        </header>
        <main className="flex-1 mx-auto w-full max-w-[1520px] px-4 sm:px-6 py-6">{children}</main>
        <footer className="border-t border-line text-xs text-muted">
          <div className="mx-auto max-w-[1520px] px-4 sm:px-6 py-4 flex flex-col sm:flex-row gap-2 justify-between font-mono text-[11px]">
            <span>
              DATA: CFTC COT (FUTURES ONLY) · SEC EDGAR FORM 4 · SQUEEZEMETRICS · NOT INVESTMENT ADVICE
            </span>
            <a href="https://github.com/kaloyantosev/cot" className="hover:text-fg">
              GITHUB
            </a>
          </div>
        </footer>
      </body>
    </html>
  );
}
