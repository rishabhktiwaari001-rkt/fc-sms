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
const MAX_CANDIDATES = 40;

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

const STOP = new Set(['the','and','with','for','set','pack','of','by','baby','kids','boys','girls','boy','girl','unisex','new','born','newborn','full','half','sleeves','in']);
const tokens = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length > 2 && !STOP.has(t));
const SYN: Record<string, string[]> = {
  purple: ['lavender', 'lilac', 'violet', 'mauve'], blue: ['navy', 'teal', 'turquoise', 'aqua'], white: ['cream', 'ivory', 'offwhite'],
  yellow: ['mustard', 'lemon'], red: ['maroon', 'wine'], pink: ['peach', 'rose', 'coral'], green: ['olive', 'mint'], grey: ['gray', 'charcoal'], brown: ['beige', 'tan', 'khaki'],
};
function colourTokens(s: string): string[] {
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

router.post('/', upload.single('photo'), async (req: AuthRequest, res) => {
  try {
    if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ success: false, error: 'ANTHROPIC_API_KEY is not set on the server' });
    if (!req.file) return res.status(400).json({ success: false, error: 'No photo uploaded' });

    const uk = req.user?.id || req.ip || 'anon'; const now = Date.now(); const h = hits.get(uk);
    if (!h || now - h.t > 3_600_000) hits.set(uk, { n: 1, t: now });
    else if (++h.n > LIMIT_PER_HOUR) return res.status(429).json({ success: false, error: 'Hourly photo limit reached. Try again later.' });

    const sid = req.storeId!;
    const mediaType = /png|webp|gif/.test(req.file.mimetype) ? req.file.mimetype : 'image/jpeg';
    const photo = { type: 'image', source: { type: 'base64', media_type: mediaType, data: req.file.buffer.toString('base64') } };

    // Lists from THIS store's catalog so the AI picks real names instead of guessing
    const subRows = (await query(`SELECT subcategory, category, COUNT(*) n, SUM(CASE WHEN quantity>0 THEN 1 ELSE 0 END) inStock FROM "CatalogItem" WHERE storeId=? AND subcategory<>'' GROUP BY subcategory, category ORDER BY inStock DESC`, [sid])).rows;
    const brandRows = (await query(`SELECT brand, COUNT(*) n FROM "CatalogItem" WHERE storeId=? AND brand IS NOT NULL AND brand<>'' GROUP BY brand ORDER BY n DESC LIMIT 120`, [sid])).rows;
    const subList = subRows.map((r: any) => r.subcategory);
    const brandList = brandRows.map((r: any) => r.brand);

    const PROMPT = `You are helping a baby-products store identify an article from a staff photo. The photo may show a price tag, label or barcode, or just the product.
Reply with ONLY a JSON object:
{
 "ids": [digits-only product/FC IDs actually readable on a tag, 6-10 digits; [] if none],
 "subcategories": [up to 2 values chosen EXACTLY from the SUBCATEGORY LIST below, best first],
 "brand": "chosen EXACTLY from the BRAND LIST if you can tell (logo/tag), else ''",
 "gender": "boys | girls | unisex | ''",
 "colors": "main colours in plain words",
 "size_text": "size/age text on the tag if visible, else ''",
 "notes": "under 15 words"
}
Never invent IDs. Only choose list values.
SUBCATEGORY LIST: ${subList.join(' | ')}
BRAND LIST: ${brandList.join(' | ')}`;
    const read = parseJson(await claude([photo, { type: 'text', text: PROMPT }], 500));
    const ids: string[] = [...new Set<string>((Array.isArray(read.ids) ? read.ids : []).map((x: any) => String(x).replace(/\D/g, '')).filter((x: string) => x.length >= 6 && x.length <= 10))];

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

    // 1) exact match from a readable tag ID
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const ex = await query(`SELECT * FROM "CatalogItem" WHERE storeId=? AND (productId IN (${ph}) OR fcId IN (${ph}))`, [sid, ...ids, ...ids]);
      if (ex.rows.length) return res.json({ success: true, mode: 'exact', read, ids, items: await enrich(ex.rows) });
    }

    // 2) candidates: same sub-category, in stock, ranked by brand / colour clues
    const subs: string[] = (Array.isArray(read.subcategories) ? read.subcategories : []).filter((s: string) => subList.includes(s));
    if (!subs.length) return res.json({ success: true, mode: 'none', read, ids, items: [] });
    const phs = subs.map(() => '?').join(',');
    let cand = (await query(`SELECT * FROM "CatalogItem" WHERE storeId=? AND subcategory IN (${phs}) AND quantity>0`, [sid, ...subs])).rows;
    if (cand.length < 3) cand = (await query(`SELECT * FROM "CatalogItem" WHERE storeId=? AND subcategory IN (${phs})`, [sid, ...subs])).rows;
    const brand = String(read.brand || '').toLowerCase();
    const gender = String(read.gender || '').toLowerCase();
    const col = colourTokens(String(read.colors || ''));
    const ranked = cand.map((r: any) => {
      const name = String(r.productName).toLowerCase();
      let s = 0;
      if (brand && String(r.brand || name).toLowerCase().includes(brand)) s += 4;
      for (const t of col) if (name.includes(t)) s += 2;
      if (gender && String(r.gender || '').toLowerCase().startsWith(gender.slice(0, 3))) s += 1;
      return { r, s };
    }).sort((a: any, b: any) => b.s - a.s || (b.r.quantity || 0) - (a.r.quantity || 0)).slice(0, MAX_CANDIDATES).map((x: any) => x.r);

    // 3) look at the photos: staff photo vs catalog photos, let the AI pick the same design
    const imgs = await Promise.all(ranked.map((r: any) => thumb(r.productId)));
    const usable = ranked.map((r: any, i: number) => ({ r, img: imgs[i] })).filter((x: any) => x.img);
    if (usable.length) {
      const content: any[] = [photo, { type: 'text', text:
        `The FIRST image is a staff photo of the real article in the store. After it come numbered catalog photos (studio shots) of candidate items.\n` +
        `Pick the candidates showing the SAME design: matching pattern/knit, colour blocks, collar/neckline, trims, print. Ignore model, background, lighting, folding or hanger. A similar-but-different style is NOT a match.\n` +
        `Reply ONLY JSON: {"matches":[{"n":<candidate number>,"confidence":<0-100>,"why":"<10 words>"}]} best first, max 5; empty list if none truly match.` }];
      usable.forEach((x: any, i: number) => {
        content.push({ type: 'text', text: `Candidate ${i + 1}: ${x.r.productName}` });
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/webp', data: x.img } });
      });
      const pick = parseJson(await claude(content, 500));
      const extra: Record<string, any> = {}; const chosen: any[] = [];
      for (const m of Array.isArray(pick.matches) ? pick.matches : []) {
        const it = usable[Number(m.n) - 1]?.r; if (!it || extra[it.productId]) continue;
        extra[it.productId] = { confidence: Number(m.confidence) || 0, why: String(m.why || '') };
        chosen.push(it);
      }
      if (chosen.length) return res.json({ success: true, mode: 'visual', read, ids, items: await enrich(chosen, extra) });
      return res.json({ success: true, mode: 'none', read, ids, items: [], checked: usable.length });
    }

    // thumbnails unavailable: fall back to name/colour ranking
    res.json({ success: true, mode: 'similar', read, ids, items: await enrich(ranked.slice(0, 6)) });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err instanceof Error ? err.message : err) });
  }
});

export default router;
