// Client-safe helpers: no dataset import, so client components stay small.

export type Signal = 'Crowded long' | 'Crowded short' | 'Neutral';

// ─── Formatting ──────────────────────────────────────────────────────────────

export const fmtInt = (n: number) => new Intl.NumberFormat('en-US').format(Math.round(n));
export function fmtSigned(n: number, digits = 0): string {
  const factor = 10 ** digits;
  const rounded = Math.round(n * factor) / factor;
  const val = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return `${val > 0 ? '+' : val < 0 ? '−' : ''}${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}
export function fmtPrice(n: number): string {
  const a = Math.abs(n);
  const digits = a < 0.1 ? 5 : a < 2 ? 4 : 2;
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
export function fmtPriceAxis(n: number): string {
  const a = Math.abs(n);
  if (a === 0) return '0';
  if (a < 0.1) return n.toFixed(4);
  if (a < 2) return n.toFixed(2);
  if (a >= 10000) return `${(n / 1000).toFixed(1)}k`;
  if (a >= 1000) return Math.round(n).toLocaleString('en-US');
  return n.toFixed(1);
}
export const fmtDate = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** The Friday a Tuesday report is published. */
export function releaseDate(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 3);
  return t.toISOString().slice(0, 10);
}
