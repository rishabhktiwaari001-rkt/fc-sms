import { Router } from 'express';
import { query } from '../lib/db';
import { authenticate, storeScope, AuthRequest } from '../middleware/auth';

// Sales Trends reads the sales history that is already saved in "SaleLine"
// (uploaded through /api/sales/import from the Dashboard, Retail Matrix or the Sales Trends > Data tab).
const router = Router();
router.use(authenticate, storeScope);

const pad = (n: number) => String(n).padStart(2, '0');
// same definition of "a sale" as the dashboard: no memberships, free samples or gift certificates
const SALE = `category NOT IN ('Free Sample Category','GiftCertificate') AND LOWER(name) NOT LIKE '%membership%'`;
const MONTH = `substr(date,1,7)`;

// sales only carry ProductID (one per size); the catalog knows the matching FC ID
async function fcIds(sid: string): Promise<Map<string, string>> {
  const r = (await query(`SELECT productId, fcId FROM "CatalogItem" WHERE storeId=?`, [sid])).rows;
  return new Map(r.map((x: any) => [String(x.productId), String(x.fcId)]));
}
const sizeList = (sizes: Record<string, { qty: number; pid: string }>, fc: Map<string, string>) =>
  Object.entries(sizes).map(([size, v]) => ({ size: size === '-' ? '' : size, qty: v.qty, pid: v.pid, fcId: fc.get(String(v.pid)) || '' })).sort((a, b) => b.qty - a.qty);


router.get('/overview', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const months = (await query(
      `SELECT ${MONTH} monthKey, MIN(date) firstDate, MAX(date) lastDate, SUM(qty) qty, SUM(gsv) gsv FROM "SaleLine" WHERE storeId=? AND ${SALE} GROUP BY monthKey ORDER BY monthKey`, [sid])).rows;
    const imports = (await query(`SELECT fromDate, toDate, lines, importedBy, importedAt FROM "SaleImport" WHERE storeId=? ORDER BY id DESC LIMIT 15`, [sid])).rows;
    res.json({ success: true, data: { months, imports } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

// category x sub-category x month totals — the front end pivots this into the season map
router.get('/cube', async (req: AuthRequest, res) => {
  try {
    const rows = (await query(
      `SELECT category, sub, ${MONTH} mk, SUM(qty) qty, SUM(gsv) gsv FROM "SaleLine" WHERE storeId=? AND ${SALE} GROUP BY category, sub, mk`, [req.storeId])).rows;
    res.json({ success: true, data: { rows } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

// best-selling articles for one calendar month (all years side by side) + what is in stock now
router.get('/articles', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const mm = pad(Math.min(12, Math.max(1, Number(req.query.month) || 1)));
    const w = [`storeId=?`, `substr(date,6,2)=?`, SALE]; const a: any[] = [sid, mm];
    if (req.query.category) { w.push('category=?'); a.push(String(req.query.category)); }
    if (req.query.sub) { w.push('sub=?'); a.push(String(req.query.sub)); }
    const rows = (await query(
      `SELECT name, brand, category, sub, substr(date,1,4) yr, size, productId pid, SUM(qty) qty, SUM(gsv) gsv FROM "SaleLine" WHERE ${w.join(' AND ')}
       GROUP BY name, brand, category, sub, yr, size, productId`, a)).rows;
    const m = new Map<string, any>();
    for (const r of rows) {
      const k = `${r.name}|${r.category}|${r.sub}`;
      let x = m.get(k); if (!x) { x = { name: r.name, brand: r.brand, category: r.category, sub: r.sub, years: {}, sizes: {}, qty: 0, gsv: 0 }; m.set(k, x); }
      const y = x.years[r.yr] || (x.years[r.yr] = { qty: 0, gsv: 0 }); y.qty += r.qty; y.gsv += r.gsv;
      if (r.qty > 0) { const sk = r.size || '-'; const sv = x.sizes[sk] || (x.sizes[sk] = { qty: 0, pid: r.pid }); sv.qty += r.qty; }
      x.qty += r.qty; x.gsv += r.gsv;
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 300);
    const top = [...m.values()].filter(t => t.qty > 0).sort((p, q) => q.qty - p.qty).slice(0, limit);
    const stock = (await query(`SELECT productName, SUM(quantity) q FROM "CatalogItem" WHERE storeId=? AND quantity>0 GROUP BY productName`, [sid])).rows;
    const sm = new Map(stock.map((s: any) => [String(s.productName).trim().toLowerCase(), s.q as number]));
    const years = [...new Set(rows.map((r: any) => r.yr))].sort();
    const fc = await fcIds(sid);
    res.json({ success: true, data: { years, items: top.map(t => ({ ...t, sizes: sizeList(t.sizes, fc), stock: sm.get(String(t.name).trim().toLowerCase()) || 0 })) } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

// stocking plan for a target month: last year's same-month demand x recent growth vs stock on hand
router.get('/plan', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const target = String(req.query.month || '');
    if (!/^\d{4}-\d{2}$/.test(target)) return res.status(400).json({ success: false, error: 'month=YYYY-MM required' });
    const [ty, tm] = target.split('-').map(Number);
    const months = (await query(`SELECT DISTINCT ${MONTH} m FROM "SaleLine" WHERE storeId=? AND ${SALE} ORDER BY m`, [sid])).rows.map((r: any) => r.m as string);
    if (!months.length) return res.json({ success: true, data: { empty: true } });

    // base month: same month last year, else the latest earlier year that has it
    let baseKey = '';
    for (let y = ty - 1; y >= ty - 4; y--) { const k = `${y}-${pad(tm)}`; if (months.includes(k)) { baseKey = k; break; } }

    // growth: last up-to-3 *completed* months where both this year and the year before exist
    const latest = months[months.length - 1];
    const pairs = months.filter(k => k < latest && months.includes(`${Number(k.slice(0, 4)) - 1}-${k.slice(5)}`)).slice(-3);
    let factor = 1, growthNote = 'No overlapping months yet, so growth is assumed flat.';
    if (pairs.length) {
      const sum = async (list: string[]) => ((await query(`SELECT COALESCE(SUM(qty),0) q FROM "SaleLine" WHERE storeId=? AND ${SALE} AND ${MONTH} IN (${list.map(() => '?').join(',')})`, [sid, ...list])).rows[0].q as number);
      const cur = await sum(pairs), prev = await sum(pairs.map(k => `${Number(k.slice(0, 4)) - 1}-${k.slice(5)}`));
      if (prev > 0) { factor = Math.min(1.8, Math.max(0.6, cur / prev)); growthNote = `Based on ${pairs.join(', ')} versus the same months a year earlier (${Math.round(cur)} vs ${Math.round(prev)} pieces).`; }
    }

    const stock = (await query(`SELECT category, subcategory sub, SUM(quantity) q, COUNT(*) skus FROM "CatalogItem" WHERE storeId=? AND quantity>0 GROUP BY category, subcategory`, [sid])).rows;
    const base = baseKey ? (await query(`SELECT category, sub, SUM(qty) q, SUM(gsv) g FROM "SaleLine" WHERE storeId=? AND ${SALE} AND ${MONTH}=? GROUP BY category, sub`, [sid, baseKey])).rows : [];
    const mp = new Map<string, any>();
    for (const b of base) mp.set(`${b.category}|${b.sub}`, { category: b.category, sub: b.sub, base: Math.max(0, b.q), baseGsv: b.g, stock: 0, skus: 0 });
    for (const s of stock) {
      const k = `${s.category}|${s.sub}`; const x = mp.get(k) || { category: s.category, sub: s.sub, base: 0, baseGsv: 0, stock: 0, skus: 0 };
      x.stock = s.q; x.skus = s.skus; mp.set(k, x);
    }

    // articles that sold in the base month — do we still hold them?
    const arts = baseKey ? (await query(
      `SELECT name, brand, category, sub, size, productId pid, SUM(qty) qty FROM "SaleLine" WHERE storeId=? AND ${SALE} AND ${MONTH}=? GROUP BY name, brand, category, sub, size, productId`, [sid, baseKey])).rows : [];
    const am = new Map<string, any>();
    for (const r of arts) {
      const k = `${r.name}|${r.category}`; let x = am.get(k);
      if (!x) { x = { name: r.name, brand: r.brand, category: r.category, sub: r.sub, qty: 0, sizes: {} }; am.set(k, x); }
      x.qty += r.qty; if (r.qty > 0) { const sk = r.size || '-'; const sv = x.sizes[sk] || (x.sizes[sk] = { qty: 0, pid: r.pid }); sv.qty += r.qty; }
    }
    const stk = (await query(`SELECT productName, SUM(quantity) q FROM "CatalogItem" WHERE storeId=? AND quantity>0 GROUP BY productName`, [sid])).rows;
    const stkMap = new Map(stk.map((s: any) => [String(s.productName).trim().toLowerCase(), s.q as number]));
    const fc = await fcIds(sid);
    const articles = [...am.values()].filter(a => a.qty > 0).sort((a, b) => b.qty - a.qty).slice(0, 150)
      .map(a => ({ ...a, sizes: sizeList(a.sizes, fc), stock: stkMap.get(String(a.name).trim().toLowerCase()) || 0 }));

    res.json({ success: true, data: { target, baseKey, factor, growthNote, rows: [...mp.values()], articles, latest } });
  } catch (e: any) { res.status(500).json({ success: false, error: e.message }); }
});

export default router;
