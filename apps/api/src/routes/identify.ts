import { Router } from 'express';
import multer from 'multer';
import { query } from '../lib/db';
import { authenticate, storeScope, AuthRequest } from '../middleware/auth';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
router.use(authenticate, storeScope);

const hits = new Map<string, { n: number; t: number }>();
const LIMIT_PER_HOUR = Number(process.env.IDENTIFY_LIMIT_PER_HOUR || 120);
const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6';
const BATCH = 40;
const MAX_BATCHES = 3;

async function claude(content: any[], maxTokens: number): Promise<string> {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL(), max_tokens: maxTokens, messages: [{ role: 'user', content }] }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`AI request failed (${r.status}): ${(await r.text()).slice(0, 200)}`);
  const b: any = await r.json();
  return (b.content || []).map((c: any) => c.text || '').join('');
}
const parseJson = (t: string): any => { try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { return {}; } };

const STOP = new Set(['the','and','with','for','set','pack','of','by','baby','kids','boys','girls','boy','girl','unisex','new','born','newborn','full','half','sleeves','in','top','shorts']);
const tokens = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length > 2 && !STOP.has(t));
const SYN: Record<string, string[]> = {
  purple: ['lavender', 'lilac', 'violet', 'mauve'], blue: ['navy', 'teal', 'turquoise', 'aqua', 'denim'], white: ['cream', 'ivory', 'offwhite'],
  yellow: ['mustard', 'lemon'], red: ['maroon', 'wine'], pink: ['peach', 'rose', 'coral'], green: ['olive', 'mint'], grey: ['gray', 'charcoal'], brown: ['beige', 'tan', 'khaki'],
};
function expand(s: string): string[] {
  const base = tokens(s); const out = new Set(base);
  for (const [k, v] of Object.entries(SYN)) if (base.includes(k) || v.some(x => base.includes(x))) { out.add(k); v.forEach(x => out.add(x)); }
  return [...out];
}

async function thumb(productId: string): Promise<string | null> {
  try {
    const r = await fetch(`https://cdn.fcglcdn.com/brainbees/images/products/219x265/${productId}a.webp`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer()).toString('base64');
  } catch { return null; }
}

router.get('/options', async (req: AuthRequest, res) => {
  try {
    const sid = req.storeId!;
    const rows = (await query(`SELECT category, subcategory, COUNT(*) n FROM "CatalogItem" WHERE storeId=? AND category<>'' GROUP BY category, subcategory ORDER BY n DESC`, [sid])).rows;
    const cats = new Map<string, string[]>();
    for (const r of rows) { if (!cats.has(r.category)) cats.set(r.category, []); if (r.subcategory) cats.get(r.category)!.push(r.subcategory); }
    const brands = (await query(`SELECT brand FROM "CatalogItem" WHERE storeId=? AND brand IS NOT NULL AND brand<>'' GROUP BY brand ORDER BY COUNT(*) DESC`, [sid])).rows.map((r: any) => r.brand);
    res.json({ success: true, categories: [...cats.entries()].map(([category, subcategories]) => ({ category, subcategories: subcategories.sort() })), brands });
  } catch (err) { res.status(500).json({ success: false, error: String(err) }); }
});

router.post('/', upload.single('photo'), async (req: AuthRequest, res) => {
  try {
    if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ success: false, error: 'ANTHROPIC_API_KEY is not set on the server' });
    const hint = String(req.body?.hint || '').trim().slice(0, 200);
    const selCat = String(req.body?.category || '').trim();
    const selSub = String(req.body?.subcategory || '').trim();
    const selBrand = String(req.body?.brand || '').trim();
    const hardFiltered = !!(selCat || selSub || selBrand);
    if (!req.file && !hint && !hardFiltered) return res.status(400).json({ success: false, error: 'Add a photo or type a description' });

    const uk = req.user?.id || req.ip || 'anon'; const now = Date.now(); const h = hits.get(uk);
    if (!h || now - h.t > 3_600_000) hits.set(uk, { n: 1, t: now });
    else if (++h.n > LIMIT_PER_HOUR) return res.status(429).json({ success: false, error: 'Hourly limit reached. Try again later.' });

    const sid = req.storeId!;
    const photo: any = req.file ? {
      type: 'image',
      source: { type: 'base64', media_type: /png|webp|gif/.test(req.file.mimetype) ? req.file.mimetype : 'image/jpeg', data: req.file.buffer.toString('base64') },
    } : null;

    const subRows = (await query(`SELECT subcategory, COUNT(*) n, SUM(CASE WHEN quantity>0 THEN 1 ELSE 0 END) inStock FROM "CatalogItem" WHERE storeId=? AND subcategory<>'' GROUP BY subcategory ORDER BY inStock DESC`, [sid])).rows;
    const brandRows = (await query(`SELECT brand, COUNT(*) n FROM "CatalogItem" WHERE storeId=? AND brand IS NOT NULL AND brand<>'' GROUP BY brand ORDER BY n DESC LIMIT 150`, [sid])).rows;
    const subList: string[] = subRows.map((r: any) => r.subcategory);
    const brandList: string[] = brandRows.map((r: any) => r.brand);

    // 1) photo: read tag + classify, using this store's real sub-category / brand lists
    let read: any = {};
    if (photo) {
      const PROMPT = `You are helping a baby-products store identify an article from a staff photo. The photo may show a price tag, label or barcode, or just the product.
Reply with ONLY a JSON object:
{
 "ids": [digits-only product/FC IDs actually readable on a tag, 6-10 digits; [] if none],
 "subcategories": [up to 3 values chosen EXACTLY from the SUBCATEGORY LIST, best first; include every list entry this garment could plausibly be filed under (e.g. a striped turtle-neck top could be T-shirts, Tops or Sweat Shirts & Jackets)],
 "keywords": [up to 8 lowercase words describing the garment that a catalog product NAME would use, e.g. striped, turtle neck, full sleeves, rib knit, polo, hooded, printed, embroidered, frill, denim, set],
 "brand": "chosen EXACTLY from the BRAND LIST if you can tell (logo/tag), else ''",
 "gender": "boys | girls | unisex | ''",
 "colors": "main colours in plain words",
 "size_text": "size/age text on the tag if visible, else ''",
 "notes": "under 15 words"
}
Never invent IDs. Only choose list values.${hint ? `\nStaff note about this item (trust it): ${hint}` : ''}
SUBCATEGORY LIST: ${subList.join(' | ')}
BRAND LIST: ${brandList.join(' | ')}`;
      read = parseJson(await claude([photo, { type: 'text', text: PROMPT }], 500));
    }
    // brand named in the staff note wins over what the AI guessed
    const hl = hint.toLowerCase();
    const hintBrand = brandList.find(b => hl.includes(b.toLowerCase()));
    if (hintBrand) read.brand = hintBrand;
    if (selSub) read.subcategories = [selSub];
    if (selBrand) read.brand = selBrand;
    read.hint = hint || undefined;

    const idsAll = [...(Array.isArray(read.ids) ? read.ids : []), ...(hint.match(/\d{6,10}/g) || [])];
    const ids: string[] = [...new Set<string>(idsAll.map((x: any) => String(x).replace(/\D/g, '')).filter((x: string) => x.length >= 6 && x.length <= 10))];

    const enrich = async (rows: any[], extra: Record<string, any> = {}) => {
      const out: any[] = [];
      for (const r of rows) {
        const fc = r.fcId || r.productId;
        const e = await query(`SELECT offer, couponCode, matchedStatus FROM "EossItem" WHERE storeId=? AND fcId=? LIMIT 1`, [sid, fc]);
        out.push({ productId: r.productId, fcId: fc, productName: r.productName, brand: r.brand, category: r.category, subcategory: r.subcategory,
          gender: r.gender, mrp: r.mrp, ctc: r.ctc, quantity: r.quantity, eoss: e.rows[0] || null, ...(extra[r.productId] || {}) });
      }
      return out;
    };

    // 2) exact match from a readable ID
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const ex = await query(`SELECT * FROM "CatalogItem" WHERE storeId=? AND (productId IN (${ph}) OR fcId IN (${ph}))`, [sid, ...ids, ...ids]);
      if (ex.rows.length) return res.json({ success: true, mode: 'exact', read, ids, items: await enrich(ex.rows) });
    }

    // 3) score the whole catalog: typed words / brand / colour / category
    const subs: string[] = (Array.isArray(read.subcategories) ? read.subcategories : []).filter((s: string) => subList.includes(s));
    const hintWords = tokens(hint).filter(t => !(hintBrand && hintBrand.toLowerCase().includes(t)));
    const brand = String(read.brand || '').toLowerCase();
    const gender = String(read.gender || '').toLowerCase();
    const col = expand(String(read.colors || ''));
    const all = (await query(`SELECT * FROM "CatalogItem" WHERE storeId=?`, [sid])).rows;
    const kw: string[] = [...new Set<string>((Array.isArray(read.keywords) ? read.keywords : []).flatMap((k: string) => tokens(String(k))))];
    const multi = String(read.colors || '').split(/,|&|\band\b/).filter((x: string) => x.trim()).length >= 3;
    const scope = all.filter((r: any) =>
      (!selSub || r.subcategory === selSub) && (!selCat || r.category === selCat) &&
      (!selBrand || String(r.brand || '').toLowerCase() === selBrand.toLowerCase()));
    const scored = scope.map((r: any) => {
      const name = `${r.productName} ${r.subcategory}`.toLowerCase();
      let s = 0;
      if (brand && String(r.brand || r.productName).toLowerCase().includes(brand)) s += 6;
      for (const t of hintWords) if (name.includes(t)) s += 4;
      for (const t of kw) if (name.includes(t)) s += 3;
      for (const t of col) if (name.includes(t)) s += 1;
      if (multi && /multi\s?colou?r/.test(name)) s += 2;
      if (subs.includes(r.subcategory)) s += 2;
      if (gender && String(r.gender || '').toLowerCase().startsWith(gender.slice(0, 3))) s += 1;
      return { r, s };
    }).filter((x: any) => hardFiltered || x.s > 1).sort((a: any, b: any) => b.s - a.s || (b.r.quantity || 0) - (a.r.quantity || 0));

    if (!scored.length) return res.json({ success: true, mode: 'none', read, ids, items: [] });

    // text only: show best name matches
    if (!photo) return res.json({ success: true, mode: 'text', read, ids, items: await enrich(scored.slice(0, 8).map((x: any) => x.r)) });

    // 4) photo + shortlist: compare staff photo with catalog photos in parallel batches
    const pool = scored.slice(0, BATCH * (hardFiltered ? 5 : MAX_BATCHES)).map((x: any) => x.r);
    const imgs = await Promise.all(pool.map((r: any) => thumb(r.productId)));
    const usable = pool.map((r: any, i: number) => ({ r, img: imgs[i] })).filter((x: any) => x.img);
    if (!usable.length) return res.json({ success: true, mode: 'similar', read, ids, items: await enrich(pool.slice(0, 6)) });

    const batches: any[][] = [];
    for (let i = 0; i < usable.length; i += BATCH) batches.push(usable.slice(i, i + BATCH));
    const picks = await Promise.all(batches.map(async (b) => {
      const content: any[] = [photo, { type: 'text', text:
        `The FIRST image is a staff photo of the real article in the store${hint ? ` (staff say: "${hint}")` : ''}. After it come numbered catalog photos (studio shots) of candidate items.\n` +
        `Pick candidates showing the SAME design: matching print/pattern, colour blocks, collar/neckline, trims, and for sets the same top AND bottom. Ignore model, background, lighting, folding or hanger. Be honest: 85+ only if the design clearly matches, 40-70 if similar, under 30 if different.\n` +
        `Always rank the 5 closest candidates. Reply ONLY JSON: {"matches":[{"n":<candidate number>,"confidence":<0-100>,"why":"<10 words>"}]} best first.` }];
      b.forEach((x: any, i: number) => {
        content.push({ type: 'text', text: `Candidate ${i + 1}: ${x.r.productName}` });
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/webp', data: x.img } });
      });
      try {
        const p = parseJson(await claude(content, 500));
        return (Array.isArray(p.matches) ? p.matches : []).map((m: any) => ({ item: b[Number(m.n) - 1]?.r, confidence: Number(m.confidence) || 0, why: String(m.why || '') })).filter((m: any) => m.item);
      } catch { return []; }
    }));
    const merged = picks.flat().sort((a: any, b: any) => b.confidence - a.confidence);
    const extra: Record<string, any> = {}; const chosen: any[] = [];
    for (const m of merged) { if (extra[m.item.productId] || chosen.length >= 5) continue; extra[m.item.productId] = { confidence: m.confidence, why: m.why }; chosen.push(m.item); }
    const searched = { items: usable.length, pool: scored.length, subs, brand: read.brand || '', keywords: kw };
    if (chosen.length) {
      const top = extra[chosen[0].productId].confidence;
      return res.json({ success: true, mode: top >= 50 ? 'visual' : 'weak', read, ids, searched, items: await enrich(chosen, extra) });
    }
    return res.json({ success: true, mode: 'none', read, ids, searched, items: [], checked: usable.length });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err instanceof Error ? err.message : err) });
  }
});

export default router;
