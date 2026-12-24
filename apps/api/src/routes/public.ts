import { Router } from 'express';
import { query } from '../lib/db';

// Public, read-only, NO login. Exposes ONLY: name, brand, age group, gender, MRP, category, FC id, productId (for photo).
// Never exposes CTC, quantity, store internals.
const router = Router();

const HIDDEN_CATS = ['Consumables', 'Marketing Collaterals', 'Free Sample Category'];
const hiddenSql = HIDDEN_CATS.map(() => '?').join(',');
const BASE = `quantity > 0 AND mrp > 0 AND category <> '' AND category NOT IN (${hiddenSql})`;

// light per-IP rate limit
const hits = new Map<string, { n: number; t: number }>();
router.use((req, res, next) => {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.t > 60_000) hits.set(ip, { n: 1, t: now });
  else if (++h.n > 240) return res.status(429).json({ success: false, error: 'Too many requests, try again in a minute.' });
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.t > 60_000) hits.delete(k);
  next();
});

async function publicStore() {
  const r = (await query(`SELECT id, name, phone FROM "Store" WHERE isActive=1 ORDER BY createdAt LIMIT 1`, [])).rows[0];
  if (!r) return null;
  const digits = String(process.env.CUSTOMER_WHATSAPP || r.phone || '').replace(/\D/g, '');
  const whatsapp = digits.length === 10 ? '91' + digits : digits;
  return { id: r.id as string, name: process.env.STORE_PUBLIC_NAME || 'FirstCry Chowk, Lucknow', whatsapp };
}

const ageKey = (a: string) => {
  const m = a.match(/^(\d+)\s*-\s*(\d+)\s*([MY])/i);
  if (!m) return 1e9;
  return (m[3].toUpperCase() === 'Y' ? 12 : 1) * 1000 + Number(m[1]) * 10 + Number(m[2]) / 100;
};
const cleanAge = (a: any) => { const s = String(a || '').trim(); return /^(0 - 0 M|101 - 101 Y)$/.test(s) ? '' : s; };

let metaCache: { t: number; v: any } | null = null;

router.get('/meta', async (_req, res) => {
  try {
    if (metaCache && Date.now() - metaCache.t < 60_000) return res.json({ success: true, data: metaCache.v });
    const store = await publicStore();
    if (!store) return res.status(404).json({ success: false, error: 'Store not found' });
    const rows = (await query(
      `SELECT category, subcategory, COUNT(*) n FROM "CatalogItem" WHERE storeId=? AND ${BASE} GROUP BY category, subcategory`,
      [store.id, ...HIDDEN_CATS])).rows;
    const cats = new Map<string, { name: string; count: number; subs: { name: string; count: number }[] }>();
    for (const r of rows) {
      if (!cats.has(r.category)) cats.set(r.category, { name: r.category, count: 0, subs: [] });
      const c = cats.get(r.category)!; c.count += r.n;
      if (r.subcategory) c.subs.push({ name: r.subcategory, count: r.n });
    }
    const categories = [...cats.values()].sort((a, b) => (a.name === 'Clothes & Shoes' ? -1 : b.name === 'Clothes & Shoes' ? 1 : b.count - a.count));
    categories.forEach(c => c.subs.sort((a, b) => b.count - a.count));
    const ages = (await query(`SELECT age FROM "CatalogItem" WHERE storeId=? AND ${BASE} AND age IS NOT NULL AND age<>'' GROUP BY age`, [store.id, ...HIDDEN_CATS])).rows
      .map((r: any) => cleanAge(r.age)).filter(Boolean).sort((a: string, b: string) => ageKey(a) - ageKey(b));
    const v = { store: { name: store.name, whatsapp: store.whatsapp }, categories, ages };
    metaCache = { t: Date.now(), v };
    res.json({ success: true, data: v });
  } catch (e: any) {
    res.status(500).json({ success: false, error: 'Something went wrong' });
  }
});

router.get('/items', async (req, res) => {
  try {
    const store = await publicStore();
    if (!store) return res.status(404).json({ success: false, error: 'Store not found' });
    const q = req.query as Record<string, string | undefined>;
    const where: string[] = ['storeId=?', BASE];
    const args: any[] = [store.id, ...HIDDEN_CATS];
    if (q.category) { where.push('category=?'); args.push(q.category); }
    if (q.sub) { where.push('subcategory=?'); args.push(q.sub); }
    if (q.age) { where.push('age=?'); args.push(q.age); }
    const g = String(q.gender || '').toLowerCase();
    if (g === 'boy') where.push(`LOWER(gender) IN ('male','both')`);
    else if (g === 'girl') where.push(`LOWER(gender) IN ('female','both')`);
    else if (g === 'unisex') where.push(`LOWER(gender)='both'`);
    if (q.brand) { where.push('brand=?'); args.push(q.brand); }
    const maxMrp = Number(q.maxMrp); if (maxMrp > 0) { where.push('mrp<=?'); args.push(maxMrp); }
    const text = String(q.q || '').trim().toLowerCase().slice(0, 60);
    if (text) for (const w of text.split(/\s+/).slice(0, 5)) { where.push('(LOWER(productName) LIKE ? OR LOWER(brand) LIKE ?)'); args.push(`%${w}%`, `%${w}%`); }
    const W = where.join(' AND ');

    const order = q.sort === 'low' ? 'mrp ASC' : q.sort === 'high' ? 'mrp DESC' : 'productName ASC';
    const limit = Math.min(Math.max(Number(q.limit) || 48, 1), 96);
    const offset = Math.max(Number(q.offset) || 0, 0);

    const total = (await query(`SELECT COUNT(*) n FROM "CatalogItem" WHERE ${W}`, args)).rows[0].n as number;
    const items = (await query(
      `SELECT fcId, productId, productName, brand, category, subcategory, age, gender, mrp FROM "CatalogItem" WHERE ${W} ORDER BY ${order}, fcId LIMIT ? OFFSET ?`,
      [...args, limit, offset])).rows.map((r: any) => ({
        id: r.fcId, pid: r.productId, name: r.productName, brand: r.brand || '', category: r.category, sub: r.subcategory || '',
        age: cleanAge(r.age), gender: ({ male: 'Boys', female: 'Girls', both: 'Unisex' } as Record<string, string>)[String(r.gender || '').toLowerCase()] || '', mrp: r.mrp,
      }));

    // facet options for the current category/sub (brands + ages), so filters match what is on screen
    const fw: string[] = ['storeId=?', BASE]; const fa: any[] = [store.id, ...HIDDEN_CATS];
    if (q.category) { fw.push('category=?'); fa.push(q.category); }
    if (q.sub) { fw.push('subcategory=?'); fa.push(q.sub); }
    let brands: string[] = [], ages: string[] = [];
    if (offset === 0) {
      brands = (await query(`SELECT brand FROM "CatalogItem" WHERE ${fw.join(' AND ')} AND brand<>'' GROUP BY brand ORDER BY COUNT(*) DESC LIMIT 60`, fa)).rows.map((r: any) => r.brand);
      ages = (await query(`SELECT age FROM "CatalogItem" WHERE ${fw.join(' AND ')} AND age<>'' GROUP BY age`, fa)).rows
        .map((r: any) => cleanAge(r.age)).filter(Boolean).sort((a: string, b: string) => ageKey(a) - ageKey(b));
    }
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ success: true, data: { total, items, brands, ages } });
  } catch (e: any) {
    res.status(500).json({ success: false, error: 'Something went wrong' });
  }
});

const cleanDesc = (d: any) => String(d || '')
  .replace(/<\s*br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<li[^>]*>/gi, '• ')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 3000);

// One article + its other in-stock sizes (same product name). No CTC, no quantity.
router.get('/item/:id', async (req, res) => {
  try {
    const store = await publicStore();
    if (!store) return res.status(404).json({ success: false, error: 'Store not found' });
    const r = (await query(
      `SELECT fcId, productId, productName, brand, category, subcategory, age, gender, mrp, description FROM "CatalogItem" WHERE storeId=? AND fcId=? AND ${BASE}`,
      [store.id, String(req.params.id), ...HIDDEN_CATS])).rows[0];
    if (!r) return res.status(404).json({ success: false, error: 'This item is no longer in stock' });
    const sib = (await query(
      `SELECT fcId, productId, age, mrp FROM "CatalogItem" WHERE storeId=? AND productName=? AND ${BASE}`,
      [store.id, r.productName, ...HIDDEN_CATS])).rows;
    const variants = sib.map((v: any) => ({ id: v.fcId, pid: v.productId, age: cleanAge(v.age), mrp: v.mrp }))
      .sort((a: any, b: any) => ageKey(a.age) - ageKey(b.age));
    const gmap: Record<string, string> = { male: 'Boys', female: 'Girls', both: 'Unisex' };
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ success: true, data: {
      id: r.fcId, pid: r.productId, name: r.productName, brand: r.brand || '', category: r.category, sub: r.subcategory || '',
      age: cleanAge(r.age), gender: gmap[String(r.gender || '').toLowerCase()] || '', mrp: r.mrp, description: cleanDesc(r.description), variants,
    } });
  } catch { res.status(500).json({ success: false, error: 'Something went wrong' }); }
});

export default router;
