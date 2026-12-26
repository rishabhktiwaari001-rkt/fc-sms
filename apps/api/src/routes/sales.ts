import { Router } from 'express';
import multer from 'multer';
import { db, query } from '../lib/db';
import { authenticate, requireRole, storeScope, AuthRequest } from '../middleware/auth';
import { parseSalesCsv } from '../services/salesCsv';

const router = Router();
router.use(authenticate, storeScope);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// GET /sales/meta — which dates are saved, and the monthly targets set in Retail Matrix
router.get('/meta', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const span = (await query(`SELECT MIN(date) AS minDate, MAX(date) AS maxDate, COUNT(*) AS lines FROM "SaleLine" WHERE storeId=?`, [sid])).rows[0];
    const months = (await query(`SELECT DISTINCT substr(date,1,7) AS m FROM "SaleLine" WHERE storeId=? ORDER BY m DESC`, [sid])).rows.map(r => r.m);
    const last = (await query(`SELECT importedAt, importedBy FROM "SaleImport" WHERE storeId=? ORDER BY id DESC LIMIT 1`, [sid])).rows[0] ?? null;
    const kv = (await query(`SELECT value FROM "RetailKV" WHERE key='rm_dsr_mt'`)).rows[0];
    let targets: Record<string, number> = {};
    try { targets = kv ? JSON.parse(kv.value) : {}; } catch { /* unreadable targets are treated as not set */ }
    res.json({ success: true, data: { ...span, months, last, targets, canManage: req.user!.role !== 'STAFF' } });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /sales/lines?from=&to= — cost and margin are left out for STAFF logins
router.get('/lines', async (req: AuthRequest, res) => {
  try {
    const from = String(req.query.from || ''), to = String(req.query.to || '');
    if (!ISO.test(from) || !ISO.test(to)) return res.status(400).json({ success: false, error: 'from and to must be YYYY-MM-DD' });
    const staffOnly = req.user!.role === 'STAFF';
    const { rows } = await query(
      `SELECT s.date, s.invoice, s.staff, s.productId, s.name, s.category, s.sub, s.brand, s.size, s.qty, s.gsv, s.nsv, s.margin, s.mrp
       FROM "SaleLine" s WHERE s.storeId=? AND s.date BETWEEN ? AND ? ORDER BY s.date, s.id`, [req.storeId!, from, to]);
    res.json({ success: true, data: rows.map(r => [r.date, r.invoice, r.staff, r.productId, r.name, r.category, r.sub, r.brand, r.size, r.qty, r.gsv, r.nsv, staffOnly ? null : r.margin, r.mrp]) });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// POST /sales/import — replaces the dates found in the file, so repeat uploads never double count
router.post('/import', requireRole('STORE_ADMIN', 'SUPER_ADMIN'), upload.single('file'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'Choose a CSV file first.' });
    const sid = req.storeId!;
    const lines = parseSalesCsv(req.file.buffer);
    const dates = [...new Set(lines.map(l => l.date))].sort();

    // A filtered export (one category, one person) would wipe the rest of those days. Ask first.
    const countDay = db.prepare(`SELECT COUNT(*) AS c FROM "SaleLine" WHERE storeId=? AND date=?`);
    const saved = dates.reduce((n, d) => n + (countDay.get(sid, d) as any).c, 0);
    const inFile = new Map<string, number>();
    for (const l of lines) inFile.set(l.date, (inFile.get(l.date) ?? 0) + 1);
    const shrinks = dates.some(d => (countDay.get(sid, d) as any).c > inFile.get(d)!);
    if (shrinks && req.body.force !== '1') {
      return res.status(409).json({ success: false, code: 'FEWER_LINES', error: `This file has fewer lines than are already saved for some dates (${lines.length} against ${saved}). It may be a filtered or incomplete report.` });
    }

    // Newest known MRP: file, then catalogue, then inward stock, then an earlier sale
    const cat = db.prepare(`SELECT mrp FROM "CatalogItem" WHERE storeId=? AND productId=? AND mrp>0 LIMIT 1`);
    const inward = db.prepare(`SELECT p.mrp FROM "LoadProduct" p JOIN "Load" l ON l.id=p.loadId WHERE l.storeId=? AND p.productId=? AND p.mrp>0 ORDER BY l.importedAt DESC LIMIT 1`);
    const past = db.prepare(`SELECT mrp FROM "SaleLine" WHERE storeId=? AND productId=? AND mrp>0 ORDER BY date DESC LIMIT 1`);
    const memo = new Map<string, number | null>();
    const mrpOf = (pid: string) => {
      if (!memo.has(pid)) memo.set(pid, ((cat.get(sid, pid) ?? inward.get(sid, pid) ?? past.get(sid, pid)) as any)?.mrp ?? null);
      return memo.get(pid)!;
    };
    const priced = lines.map(l => ({ ...l, storeId: sid, mrp: l.mrp ?? mrpOf(l.productId) }));

    const del = db.prepare(`DELETE FROM "SaleLine" WHERE storeId=? AND date=?`);
    const ins = db.prepare(`INSERT INTO "SaleLine"(storeId,date,invoice,staff,productId,name,category,sub,brand,size,qty,gsv,nsv,margin,mrp)
      VALUES(@storeId,@date,@invoice,@staff,@productId,@name,@category,@sub,@brand,@size,@qty,@gsv,@nsv,@margin,@mrp)`);
    db.transaction(() => {
      for (const d of dates) del.run(sid, d);
      for (const l of priced) ins.run(l);
      db.prepare(`INSERT INTO "SaleImport"(storeId,fromDate,toDate,lines,importedBy) VALUES(?,?,?,?,?)`).run(sid, dates[0], dates[dates.length - 1], lines.length, req.user!.name);
    })();
    res.json({ success: true, data: { lines: lines.length, from: dates[0], to: dates[dates.length - 1], replaced: saved } });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err?.message || 'The file could not be read.' });
  }
});

// Walk-ins and last-year sales typed into the DSR. Shared with the DSR tab in Retail Matrix, so keys are kept as that tab saves them.
router.get('/dsr', async (_req, res) => {
  try {
    const kv = (await query(`SELECT value FROM "RetailKV" WHERE key='rm_dsr'`)).rows[0];
    let d = {}; try { d = kv ? JSON.parse(kv.value) : {}; } catch { /* unreadable entries are treated as empty */ }
    res.json({ success: true, data: d });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});
router.put('/dsr', async (req, res) => {
  try {
    const { key, walking, lySale } = req.body ?? {};
    if (!ISO.test(key) || !(Number(walking) >= 0) || !(Number(lySale) >= 0)) return res.status(400).json({ success: false, error: 'Enter numbers of zero or more.' });
    const kv = (await query(`SELECT value FROM "RetailKV" WHERE key='rm_dsr'`)).rows[0];
    let d: Record<string, any> = {};
    if (kv) { try { d = JSON.parse(kv.value); } catch { return res.status(500).json({ success: false, error: 'Saved DSR entries could not be read, so nothing was changed.' }); } }
    d[key] = { ...d[key], walking: Number(walking), lySale: Number(lySale) };
    await query(`INSERT INTO "RetailKV"(key,value,updatedAt) VALUES('rm_dsr',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt`, [JSON.stringify(d)]);
    res.json({ success: true, data: d });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /sales/year — monthly totals and daily sales for the Financial year tab (same sales definition as the dashboard)
const SALE = `category NOT IN ('Free Sample Category','GiftCertificate') AND LOWER(name) NOT LIKE '%membership%'`;
const monthsKey = (sid: string) => `fy_months:${sid}`;
async function typedMonths(sid: string): Promise<Record<string, number>> {
  const kv = (await query(`SELECT value FROM "RetailKV" WHERE key=?`, [monthsKey(sid)])).rows[0];
  return kv ? JSON.parse(kv.value) : {};
}
router.get('/year', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const months = (await query(`SELECT substr(date,1,7) AS m, SUM(gsv) AS gsv, SUM(qty) AS qty, COUNT(DISTINCT invoice) AS bills, MIN(date) AS first, MAX(date) AS last FROM "SaleLine" WHERE storeId=? AND ${SALE} GROUP BY m ORDER BY m`, [sid])).rows;
    const days = (await query(`SELECT date, SUM(gsv) AS gsv FROM "SaleLine" WHERE storeId=? AND ${SALE} GROUP BY date`, [sid])).rows;
    res.json({ success: true, data: { months, days: Object.fromEntries(days.map(d => [d.date, d.gsv])), typed: await typedMonths(sid) } });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// PUT /sales/month — a month's total typed in when there is no report for it. Blank or zero removes it.
router.put('/month', requireRole('STORE_ADMIN', 'SUPER_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const entries = Object.entries(req.body?.months ?? {}) as [string, unknown][];
    if (!entries.length || entries.some(([m, v]) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || !(Number(v) >= 0))) return res.status(400).json({ success: false, error: 'Enter sales as a number of zero or more.' });
    const t = await typedMonths(req.storeId!);
    for (const [m, v] of entries) { if (Number(v) > 0) t[m] = Number(v); else delete t[m]; }
    await query(`INSERT INTO "RetailKV"(key,value,updatedAt) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt`, [monthsKey(req.storeId!), JSON.stringify(t)]);
    res.json({ success: true, data: t });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

// PUT /sales/target — same store of monthly targets that Retail Matrix uses
router.put('/target', requireRole('STORE_ADMIN', 'SUPER_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const { month, target } = req.body ?? {};
    if (!/^\d{4}-\d{2}$/.test(month) || !(Number(target) >= 0)) return res.status(400).json({ success: false, error: 'Enter a valid target.' });
    const kv = (await query(`SELECT value FROM "RetailKV" WHERE key='rm_dsr_mt'`)).rows[0];
    let t: Record<string, number> = {};
    try { t = kv ? JSON.parse(kv.value) : {}; } catch { /* start again */ }
    t[month] = Number(target);
    await query(`INSERT INTO "RetailKV"(key,value,updatedAt) VALUES('rm_dsr_mt',?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=excluded.updatedAt`, [JSON.stringify(t)]);
    res.json({ success: true, data: t });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

export default router;
