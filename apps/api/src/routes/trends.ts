import { Router } from 'express';
import multer from 'multer';
import XLSX from 'xlsx';
import { db, query, uid } from '../lib/db';
import { authenticate, storeScope, AuthRequest } from '../middleware/auth';

// Sales history for the "Sales Trends" tab. Every Article Sales Report that is uploaded
// (here, or through Retail Matrix) is boiled down to month x article totals and kept,
// so last year + this year can be compared without re-uploading anything.
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024 } });
router.use(authenticate, storeScope);

const norm = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const num = (v: any) => { const n = parseFloat(String(v ?? '').replace(/[, ₹]/g, '')); return Number.isFinite(n) ? n : 0; };
const pad = (n: number) => String(n).padStart(2, '0');

function parseCsv(text: string): Record<string, string>[] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows: string[][] = [];
  let cur = '', row: string[] = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
    else cur += c;
  }
  row.push(cur); if (row.some(x => x.trim())) rows.push(row);
  if (rows.length < 2) return [];
  const head = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => { const o: Record<string, string> = {}; head.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); }); return o; });
}

function toRows(buf: Buffer): Record<string, any>[] {
  if (buf.length > 3 && buf[0] === 0x50 && buf[1] === 0x4b) { // xlsx (zip)
    const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }) as any[];
  }
  return parseCsv(buf.toString('utf8'));
}

function parseDate(v: any): { y: number; m: number; d: number } | null {
  if (v instanceof Date) { const t = new Date(v.getTime() + 12 * 3600e3); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; }
  const s = String(v || '').trim().replace(/\s.*$/, '');
  if (!s) return null;
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/); if (m) return { y: +m[3], m: +m[2], d: +m[1] };
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2})$/); if (m) return { y: 2000 + +m[3], m: +m[2], d: +m[1] };
  m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/); if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  const t = new Date(s); if (!isNaN(t.getTime())) return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
  return null;
}

interface Agg { monthKey: string; productId: string; productName: string; category: string; subcategory: string; brand: string; size: string; qty: number; gsv: number }
interface MonthSpan { first: string; last: string; rows: number }

export async function importSalesFile(storeId: string, buf: Buffer, fileName: string, userId: string | undefined, force = false) {
  const raw = toRows(buf);
  if (!raw.length) throw Object.assign(new Error('The file is empty.'), { status: 400 });
  const keys = Object.keys(raw[0]);
  const find = (...names: string[]) => keys.find(k => names.includes(norm(k))) || '';
  const cDate = find('billdate', 'date', 'invoicedate'), cPid = find('productid', 'articleid', 'productcode');
  const cName = find('productname', 'product', 'articlename'), cCat = find('category');
  const cSub = find('subcategory', 'subcat'), cBrand = find('brand'), cQty = find('quantity', 'qty');
  const cGsv = find('gsv', 'netamount', 'amount'), cSize = find('afssize', 'size', 'agesize');
  if (!cDate || !cQty || !cCat || (!cName && !cPid)) {
    throw Object.assign(new Error(`This does not look like an Article Sales Report. Needed columns: BillDate, Quantity, Category, ProductName/ProductID. Found: ${keys.slice(0, 20).join(', ')}`), { status: 400 });
  }

  const agg = new Map<string, Agg>();
  const span = new Map<string, MonthSpan>();
  let read = 0, skipped = 0;
  for (const r of raw) {
    const dt = parseDate(r[cDate]);
    if (!dt) { skipped++; continue; }
    const cat = String(r[cCat] || '').trim();
    const name = String(r[cName] || '').trim();
    if (!cat || /^giftcertificate$/i.test(cat) || /free sample/i.test(cat) || /membership/i.test(name)) { skipped++; continue; }
    read++;
    const mk = `${dt.y}-${pad(dt.m)}`, iso = `${mk}-${pad(dt.d)}`;
    const pid = String(r[cPid] || '').trim().replace(/\.0$/, '') || name;
    const k = `${mk}|${pid}`;
    let a = agg.get(k);
    if (!a) { a = { monthKey: mk, productId: pid, productName: name, category: cat, subcategory: String(r[cSub] || '').trim(), brand: String(r[cBrand] || '').trim(), size: String(r[cSize] || '').trim(), qty: 0, gsv: 0 }; agg.set(k, a); }
    a.qty += num(r[cQty]); a.gsv += num(r[cGsv]);
    const sp = span.get(mk) || { first: iso, last: iso, rows: 0 };
    if (iso < sp.first) sp.first = iso; if (iso > sp.last) sp.last = iso; sp.rows++;
    span.set(mk, sp);
  }
  if (!agg.size) throw Object.assign(new Error('No valid sale rows found (check the BillDate format).'), { status: 400 });

  const existing = (await query(`SELECT monthKey, firstDate, lastDate FROM "SaleMonth" WHERE storeId=?`, [storeId])).rows as any[];
  const exMap = new Map(existing.map(e => [e.monthKey, e]));
  const saved: string[] = [], kept: string[] = [];
  const insAgg = db.prepare(`INSERT OR REPLACE INTO "SaleAgg"(storeId,monthKey,productId,productName,category,subcategory,brand,size,qty,gsv) VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const delMonth = db.prepare(`DELETE FROM "SaleAgg" WHERE storeId=? AND monthKey=?`);
  const putMonth = db.prepare(`INSERT INTO "SaleMonth"(storeId,monthKey,firstDate,lastDate,rowsRead,fileName,importedAt) VALUES(?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(storeId,monthKey) DO UPDATE SET firstDate=excluded.firstDate,lastDate=excluded.lastDate,rowsRead=excluded.rowsRead,fileName=excluded.fileName,importedAt=excluded.importedAt`);
  const byMonth = new Map<string, Agg[]>();
  for (const a of agg.values()) { if (!byMonth.has(a.monthKey)) byMonth.set(a.monthKey, []); byMonth.get(a.monthKey)!.push(a); }

  db.transaction(() => {
    for (const [mk, list] of byMonth) {
      const sp = span.get(mk)!, ex = exMap.get(mk);
      // never let a shorter / partial report overwrite a month we already hold more completely
      if (ex && !force && !(sp.first <= ex.firstDate && sp.last >= ex.lastDate)) { kept.push(mk); continue; }
      delMonth.run(storeId, mk);
      for (const a of list) insAgg.run(storeId, mk, a.productId, a.productName, a.category, a.subcategory, a.brand, a.size, a.qty, a.gsv);
      putMonth.run(storeId, mk, sp.first, sp.last, sp.rows, fileName);
      saved.push(mk);
    }
    db.prepare(`INSERT INTO "SaleImport"(id,storeId,fileName,months,keptMonths,rowsRead,importedBy) VALUES(?,?,?,?,?,?,?)`)
      .run(uid(), storeId, fileName, saved.sort().join(','), kept.sort().join(','), read, userId || '');
  })();
  return { saved: saved.sort(), kept: kept.sort(), rows: read, skipped };
}

router.post('/import', upload.single('file'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
    const r = await importSalesFile(req.storeId!, req.file.buffer, req.file.originalname, req.user?.id, req.query.force === '1');
    res.json({ success: true, data: r });
  } catch (e: any) {
    res.status(e.status || 500).json({ success: false, error: e.message });
  }
});

router.get('/overview', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const months = (await query(
      `SELECT m.monthKey, m.firstDate, m.lastDate, m.fileName, m.importedAt, COALESCE(SUM(a.qty),0) qty, COALESCE(SUM(a.gsv),0) gsv
       FROM "SaleMonth" m LEFT JOIN "SaleAgg" a ON a.storeId=m.storeId AND a.monthKey=m.monthKey WHERE m.storeId=? GROUP BY m.monthKey ORDER BY m.monthKey`, [sid])).rows;
    const imports = (await query(`SELECT fileName, importedAt, months, keptMonths, rowsRead FROM "SaleImport" WHERE storeId=? ORDER BY importedAt DESC LIMIT 15`, [sid])).rows;
    res.json({ success: true, data: { months, imports } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

// category x sub-category x month totals — the front end pivots this into heat maps
router.get('/cube', async (req: AuthRequest, res) => {
  try {
    const rows = (await query(
      `SELECT category, subcategory sub, monthKey mk, SUM(qty) qty, SUM(gsv) gsv FROM "SaleAgg" WHERE storeId=? GROUP BY category, subcategory, monthKey`, [req.storeId])).rows;
    res.json({ success: true, data: { rows } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

// best-selling articles for one calendar month (all years side by side) + what is in stock now
router.get('/articles', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const mm = pad(Math.min(12, Math.max(1, Number(req.query.month) || 1)));
    const w = [`storeId=?`, `substr(monthKey,6,2)=?`, `qty>0`]; const a: any[] = [sid, mm];
    if (req.query.category) { w.push('category=?'); a.push(String(req.query.category)); }
    if (req.query.sub) { w.push('subcategory=?'); a.push(String(req.query.sub)); }
    const rows = (await query(
      `SELECT productName, brand, category, subcategory sub, substr(monthKey,1,4) yr, size, SUM(qty) qty, SUM(gsv) gsv FROM "SaleAgg" WHERE ${w.join(' AND ')}
       GROUP BY productName, brand, category, subcategory, yr, size`, a)).rows;
    const m = new Map<string, any>();
    for (const r of rows) {
      const k = `${r.productName}|${r.category}|${r.sub}`;
      let x = m.get(k); if (!x) { x = { name: r.productName, brand: r.brand, category: r.category, sub: r.sub, years: {}, sizes: {}, qty: 0, gsv: 0 }; m.set(k, x); }
      const y = x.years[r.yr] || (x.years[r.yr] = { qty: 0, gsv: 0 }); y.qty += r.qty; y.gsv += r.gsv;
      if (r.size) x.sizes[r.size] = (x.sizes[r.size] || 0) + r.qty;
      x.qty += r.qty; x.gsv += r.gsv;
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 300);
    const top = [...m.values()].sort((p, q) => q.qty - p.qty).slice(0, limit);
    const stock = (await query(`SELECT productName, SUM(quantity) q FROM "CatalogItem" WHERE storeId=? AND quantity>0 GROUP BY productName`, [sid])).rows;
    const sm = new Map(stock.map((s: any) => [String(s.productName).trim().toLowerCase(), s.q as number]));
    const years = [...new Set(rows.map((r: any) => r.yr))].sort();
    res.json({ success: true, data: { years, items: top.map(t => ({ ...t, stock: sm.get(String(t.name).trim().toLowerCase()) || 0 })) } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

// stocking plan for a target month: last year's same-month demand x recent growth vs stock on hand
router.get('/plan', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const target = String(req.query.month || '');
    if (!/^\d{4}-\d{2}$/.test(target)) return res.status(400).json({ success: false, error: 'month=YYYY-MM required' });
    const [ty, tm] = target.split('-').map(Number);
    const months = (await query(`SELECT monthKey FROM "SaleMonth" WHERE storeId=? ORDER BY monthKey`, [sid])).rows.map((r: any) => r.monthKey as string);
    if (!months.length) return res.json({ success: true, data: { empty: true } });

    // base month: same month last year, else the latest earlier year that has it
    let baseKey = '';
    for (let y = ty - 1; y >= ty - 4; y--) { const k = `${y}-${pad(tm)}`; if (months.includes(k)) { baseKey = k; break; } }

    // growth: last up-to-3 *completed* months where both this year and the year before exist
    const latest = months[months.length - 1];
    const pairs = months.filter(k => k < latest && months.includes(`${Number(k.slice(0, 4)) - 1}-${k.slice(5)}`)).slice(-3);
    let factor = 1, growthNote = 'No overlapping months yet, so growth is assumed flat.';
    if (pairs.length) {
      const sum = async (list: string[]) => ((await query(`SELECT COALESCE(SUM(qty),0) q FROM "SaleAgg" WHERE storeId=? AND monthKey IN (${list.map(() => '?').join(',')})`, [sid, ...list])).rows[0].q as number);
      const cur = await sum(pairs), prev = await sum(pairs.map(k => `${Number(k.slice(0, 4)) - 1}-${k.slice(5)}`));
      if (prev > 0) { factor = Math.min(1.8, Math.max(0.6, cur / prev)); growthNote = `Based on ${pairs.join(', ')} versus the same months a year earlier (${Math.round(cur)} vs ${Math.round(prev)} pieces).`; }
    }

    const stock = (await query(`SELECT category, subcategory sub, SUM(quantity) q, COUNT(*) skus FROM "CatalogItem" WHERE storeId=? AND quantity>0 GROUP BY category, subcategory`, [sid])).rows;
    const base = baseKey ? (await query(`SELECT category, subcategory sub, SUM(qty) q, SUM(gsv) g FROM "SaleAgg" WHERE storeId=? AND monthKey=? GROUP BY category, subcategory`, [sid, baseKey])).rows : [];
    const mp = new Map<string, any>();
    for (const b of base) mp.set(`${b.category}|${b.sub}`, { category: b.category, sub: b.sub, base: b.q, baseGsv: b.g, stock: 0, skus: 0 });
    for (const s of stock) {
      const k = `${s.category}|${s.sub}`; const x = mp.get(k) || { category: s.category, sub: s.sub, base: 0, baseGsv: 0, stock: 0, skus: 0 };
      x.stock = s.q; x.skus = s.skus; mp.set(k, x);
    }

    // articles that sold in the base month — do we still hold them?
    const arts = baseKey ? (await query(
      `SELECT productName, brand, category, subcategory sub, size, SUM(qty) qty FROM "SaleAgg" WHERE storeId=? AND monthKey=? AND qty>0 GROUP BY productName, brand, category, subcategory, size`, [sid, baseKey])).rows : [];
    const am = new Map<string, any>();
    for (const r of arts) {
      const k = `${r.productName}|${r.category}`; let x = am.get(k);
      if (!x) { x = { name: r.productName, brand: r.brand, category: r.category, sub: r.sub, qty: 0, sizes: {} }; am.set(k, x); }
      x.qty += r.qty; if (r.size) x.sizes[r.size] = (x.sizes[r.size] || 0) + r.qty;
    }
    const stk = (await query(`SELECT productName, SUM(quantity) q FROM "CatalogItem" WHERE storeId=? AND quantity>0 GROUP BY productName`, [sid])).rows;
    const stkMap = new Map(stk.map((s: any) => [String(s.productName).trim().toLowerCase(), s.q as number]));
    const articles = [...am.values()].sort((a, b) => b.qty - a.qty).slice(0, 150).map(a => ({ ...a, stock: stkMap.get(String(a.name).trim().toLowerCase()) || 0 }));

    res.json({ success: true, data: { target, baseKey, factor, growthNote, rows: [...mp.values()], articles, latest } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

export default router;
