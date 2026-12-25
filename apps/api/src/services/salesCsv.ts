import { parse } from 'csv-parse/sync';

export interface SaleInput {
  date: string; invoice: string; staff: string; productId: string; name: string;
  category: string; sub: string; brand: string; size: string;
  qty: number; gsv: number; nsv: number; margin: number; mrp: number | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const num = (s: string | undefined) => { const n = parseFloat(String(s ?? '').replace(/[,₹\s]/g, '')); return Number.isFinite(n) ? n : 0; };

// Reports use DD/MM/YYYY (or DD/MM/YY). ISO dates are accepted too.
export function toIsoDate(raw: string): string | null {
  const s = String(raw || '').trim().split(' ')[0];
  let y = 0, m = 0, d = 0;
  let x = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/);
  if (x) { d = +x[1]; m = +x[2]; y = +x[3]; if (y < 100) y += 2000; }
  else if ((x = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/))) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0, 10);
}

// Customer name and mobile number are deliberately never read or stored.
export function parseSalesCsv(buffer: Buffer): SaleInput[] {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '').replace(/\\"/g, '""');
  const rows = parse(text, { columns: true, skip_empty_lines: true, trim: true, relax_quotes: true, relax_column_count: true }) as Record<string, string>[];
  if (!rows.length) throw new Error('The file is empty.');

  const keys = Object.keys(rows[0]);
  const col = (...names: string[]) => keys.find(k => names.includes(norm(k)));
  const c = {
    date: col('billdate', 'date'), invoice: col('invoicenumber', 'invoiceno', 'invoice'), staff: col('salesperson', 'saleperson'),
    pid: col('productid', 'articleid'), name: col('productname', 'product'), cat: col('category'), sub: col('subcategory'),
    brand: col('brand'), size: col('afssize', 'size'), qty: col('quantity', 'qty'), gsv: col('gsv'), nsv: col('nsv'), margin: col('netmargin'), mrp: col('mrp'),
  };
  const need: [string, string | undefined][] = [['BillDate', c.date], ['InvoiceNumber', c.invoice], ['ProductID', c.pid], ['Category', c.cat], ['Quantity', c.qty], ['GSV', c.gsv], ['NSV', c.nsv], ['NetMargin', c.margin]];
  const missing = need.filter(n => !n[1]).map(n => n[0]);
  if (missing.length) throw new Error(`This is not an Article Sale Report. Missing columns: ${missing.join(', ')}.`);

  const get = (r: Record<string, string>, k?: string) => (k ? String(r[k] ?? '').trim() : '');
  return rows.map((r, i) => {
    const date = toIsoDate(get(r, c.date));
    if (!date) throw new Error(`Row ${i + 2} has a bill date that can't be read: "${get(r, c.date)}". Nothing was saved.`);
    const mrp = num(get(r, c.mrp));
    return {
      date, invoice: get(r, c.invoice), staff: get(r, c.staff).replace(/\s+/g, ' ').toLowerCase().replace(/\b\w/g, x => x.toUpperCase()),
      productId: get(r, c.pid), name: get(r, c.name), category: get(r, c.cat), sub: get(r, c.sub), brand: get(r, c.brand), size: get(r, c.size),
      qty: Math.round(num(get(r, c.qty))), gsv: num(get(r, c.gsv)), nsv: num(get(r, c.nsv)), margin: num(get(r, c.margin)), mrp: mrp > 0 ? mrp : null,
    };
  });
}
