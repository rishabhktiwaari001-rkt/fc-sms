import { Router } from 'express';
import multer from 'multer';
import { query } from '../lib/db';
import { authenticate, storeScope, AuthRequest } from '../middleware/auth';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
router.use(authenticate, storeScope);

// light per-user cap to protect API spend (resets hourly)
const hits = new Map<string, { n: number; t: number }>();
const LIMIT_PER_HOUR = Number(process.env.IDENTIFY_LIMIT_PER_HOUR || 120);

const PROMPT = `You are helping a baby-products retail store identify an article from a staff photo.
The photo may show a price tag / label / barcode, or just the product itself.
Reply with ONLY a JSON object, no other text:
{
 "ids": [digits-only product IDs or FC IDs printed on the tag or packaging, 6 to 10 digits each; [] if none readable],
 "brand": "brand name if visible, else ''",
 "name": "product name text if printed, else ''",
 "item_type": "short generic type, e.g. 'formal shoes', 'sweater', 'feeding bottle', 'romper'",
 "color": "main colour(s)",
 "gender": "boys | girls | unisex | ''",
 "size_text": "size or age text on the tag if visible, else ''",
 "notes": "anything else useful in under 15 words"
}
Do not guess IDs. Only include digits you can actually read.`;

const STOP = new Set(['the','and','with','for','set','pack','of','by','baby','kids','boys','girls','boy','girl','unisex','new','born','newborn']);
const tokens = (s: string) =>
  String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length > 2 && !STOP.has(t));

router.post('/', upload.single('photo'), async (req: AuthRequest, res) => {
  try {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return res.status(500).json({ success: false, error: 'ANTHROPIC_API_KEY is not set on the server' });
    if (!req.file) return res.status(400).json({ success: false, error: 'No photo uploaded' });

    const uidKey = req.user?.id || req.ip || 'anon';
    const now = Date.now();
    const h = hits.get(uidKey);
    if (!h || now - h.t > 3_600_000) hits.set(uidKey, { n: 1, t: now });
    else if (++h.n > LIMIT_PER_HOUR) return res.status(429).json({ success: false, error: 'Hourly photo limit reached. Try again later.' });

    const mediaType = /png|webp|gif/.test(req.file.mimetype) ? req.file.mimetype : 'image/jpeg';
    const ai = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
        max_tokens: 500,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: req.file.buffer.toString('base64') } },
            { type: 'text', text: PROMPT },
          ],
        }],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!ai.ok) {
      const t = await ai.text();
      return res.status(502).json({ success: false, error: `AI request failed (${ai.status}): ${t.slice(0, 200)}` });
    }
    const body: any = await ai.json();
    const text: string = (body.content || []).map((c: any) => c.text || '').join('');
    let read: any = {};
    try { read = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { read = {}; }
    const ids: string[] = [...new Set<string>((Array.isArray(read.ids) ? read.ids : []).map((x: any) => String(x).replace(/\D/g, '')).filter((x: string) => x.length >= 6 && x.length <= 10))];

    const sid = req.storeId!;
    const enrich = async (rows: any[]) => {
      const out: any[] = [];
      for (const r of rows) {
        const fc = r.fcId || r.productId;
        const e = await query(`SELECT offer, couponCode, matchedStatus FROM "EossItem" WHERE storeId=? AND fcId=? LIMIT 1`, [sid, fc]);
        out.push({
          productId: r.productId, fcId: fc, productName: r.productName, brand: r.brand, category: r.category,
          subcategory: r.subcategory, gender: r.gender, mrp: r.mrp, ctc: r.ctc, quantity: r.quantity,
          score: r.score, eoss: e.rows[0] || null,
        });
      }
      return out;
    };

    // 1) exact match on a readable ID
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      const ex = await query(
        `SELECT * FROM "CatalogItem" WHERE storeId=? AND (productId IN (${ph}) OR fcId IN (${ph}))`,
        [sid, ...ids, ...ids]
      );
      if (ex.rows.length) return res.json({ success: true, mode: 'exact', read, items: await enrich(ex.rows) });
      // ID read but not in this store's catalog: say so, fall through to similar
    }

    // 2) similar items by brand / type / colour / name words
    const want = tokens([read.item_type, read.color, read.name].join(' '));
    const brand = String(read.brand || '').toLowerCase().trim();
    const gender = String(read.gender || '').toLowerCase();
    if (!want.length && !brand) return res.json({ success: true, mode: 'none', read, ids, items: [] });
    const all = await query(`SELECT * FROM "CatalogItem" WHERE storeId=?`, [sid]);
    const scored = all.rows.map((r: any) => {
      const hay = `${r.productName} ${r.subcategory} ${r.category}`.toLowerCase();
      let s = 0;
      if (brand && String(r.brand || r.productName).toLowerCase().includes(brand)) s += 5;
      for (const t of want) if (hay.includes(t)) s += 3;
      if (gender && String(r.gender || '').toLowerCase().startsWith(gender.slice(0, 3))) s += 1;
      return { ...r, score: s };
    }).filter((r: any) => r.score >= 4).sort((a: any, b: any) => b.score - a.score || (b.quantity || 0) - (a.quantity || 0)).slice(0, 8);

    res.json({ success: true, mode: scored.length ? 'similar' : 'none', read, ids, items: await enrich(scored) });
  } catch (err) {
    res.status(500).json({ success: false, error: String(err) });
  }
});

export default router;
