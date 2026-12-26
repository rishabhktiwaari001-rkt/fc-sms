// Sales maths for the dashboard. Definitions match Retail Matrix:
// memberships and free samples are not sales; returns are negative lines.
export interface Line {
  date: string; invoice: string; staff: string; pid: string; name: string; cat: string; sub: string; brand: string; size: string;
  qty: number; gsv: number; nsv: number; margin: number | null; mrp: number | null;
}
export type RawLine = [string, string, string, string, string, string, string, string, string, number, number, number, number | null, number | null];
export const toLine = (r: RawLine): Line => ({ date: r[0], invoice: r[1], staff: r[2] || 'Not recorded', pid: r[3], name: r[4], cat: r[5] || 'Other', sub: r[6] || 'Other', brand: r[7] || 'No brand', size: r[8] || 'No size', qty: r[9], gsv: r[10], nsv: r[11], margin: r[12], mrp: r[13] });
export const isSale = (l: Line) => l.cat !== 'Free Sample Category' && l.cat !== 'GiftCertificate' && !/membership/i.test(l.name);

export type MetricKey = 'gsv' | 'mrp' | 'nsv' | 'ctc' | 'margin' | 'bills' | 'avg' | 'items';
export interface Agg extends Record<MetricKey, number> {
  qty: number; priced: number; sold: number; pricedMrp: number; pricedGsv: number; smallBills: number;
}
export function aggregate(lines: Line[]): Agg {
  let gsv = 0, mrp = 0, nsv = 0, margin = 0, qty = 0, priced = 0, sold = 0, pricedMrp = 0, pricedGsv = 0;
  const perBill = new Map<string, number>();
  for (const l of lines) {
    gsv += l.gsv; nsv += l.nsv; margin += l.margin ?? 0; qty += l.qty; sold++;
    if (l.mrp) {
      const full = l.qty < 0 ? Math.min(l.mrp * l.qty, l.gsv) : Math.max(l.mrp * l.qty, l.gsv);
      mrp += full; pricedMrp += full; pricedGsv += l.gsv; priced++;
    } else mrp += l.gsv; // MRP is never below the selling price, so the total is an "at least" figure
    perBill.set(l.invoice, (perBill.get(l.invoice) ?? 0) + l.qty);
  }
  const bills = perBill.size;
  let smallBills = 0;
  perBill.forEach(q => { if (q <= 2) smallBills++; });
  return { gsv, mrp, nsv, margin, ctc: nsv - margin, bills, avg: bills ? gsv / bills : 0, items: bills ? qty / bills : 0, qty, priced, sold, pricedMrp, pricedGsv, smallBills };
}
export function groupBy(lines: Line[], key: (l: Line) => string) {
  const m = new Map<string, Line[]>();
  for (const l of lines) { const k = key(l); const a = m.get(k); if (a) a.push(l); else m.set(k, [l]); }
  return [...m].map(([k, ls]) => ({ key: k, lines: ls, a: aggregate(ls) }));
}

// Dates are plain YYYY-MM-DD strings, handled in UTC so no day ever shifts
const DAY = 86400000;
const t = (d: string) => Date.parse(d + 'T00:00:00Z');
export const addDays = (d: string, n: number) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY);
export const daysInMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
export const monthAdd = (ym: string, n: number) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
export const weekStart = (d: string) => addDays(d, -((new Date(t(d)).getUTCDay() + 6) % 7));
const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(t(d)).toLocaleDateString('en-IN', { timeZone: 'UTC', ...o });
export const dayShort = (d: string) => f(d, { day: 'numeric', month: 'short' });
export const dayLong = (d: string) => f(d, { weekday: 'long', day: 'numeric', month: 'short' });
export const monthName = (ym: string) => f(ym + '-01', { month: 'long', year: 'numeric' });
export const rangeName = (a: string, b: string) => (a === b ? dayShort(a) : a.slice(0, 7) === b.slice(0, 7) ? `${+a.slice(8)}–${dayShort(b)}` : `${dayShort(a)} – ${dayShort(b)}`);

export const rs = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
export function rsShort(n: number) {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(2)} L`;
  return rs(n);
}
export const rsAxis = (n: number) => { const a = Math.abs(n), s = n < 0 ? '−' : ''; return a >= 1e5 ? `${s}₹${+(a / 1e5).toFixed(1)}L` : a >= 1000 ? `${s}₹${+(a / 1000).toFixed(1)}k` : `${s}₹${Math.round(a)}`; };
export const pct = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`;

// Walk-ins and last-year sales typed into the DSR. Retail Matrix stores each day under toISOString() of local
// midnight (the day before, in India), so the same key is used here.
export type Manual = Record<string, { walking?: number; lySale?: number }>;
export const dsrKey = (d: string) => new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8)).toISOString().slice(0, 10);
export const yearBack = (d: string) => { const y = `${+d.slice(0, 4) - 1}${d.slice(4)}`; return y.endsWith('02-29') ? y.slice(0, 8) + '28' : y; };
