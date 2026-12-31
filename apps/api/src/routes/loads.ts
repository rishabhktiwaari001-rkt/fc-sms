import { Router } from 'express';
import multer from 'multer';
import { query, uid } from '../lib/db';
import { authenticate, storeScope, AuthRequest } from '../middleware/auth';
import { parseInwardCsv, aggregateLoad } from '../services/csv';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
router.use(authenticate, storeScope);

router.get('/', async (req: AuthRequest, res) => {
  try {
    const loads = await query(
      `SELECT l.*, (SELECT COUNT(*) FROM "LoadProduct" lp WHERE lp.loadId=l.id) as _count_products
       FROM "Load" l WHERE l.storeId=? ORDER BY l.importedAt DESC`,
      [req.storeId!]
    );
    return res.json({ success: true, data: loads.rows.map(mapLoad) });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /api/loads/search-product?q=  — find which loads contain a product
router.get('/search-product', async (req: AuthRequest, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ success: true, data: [] });
    const like = `%${q}%`;
    const rows = await query(
      `SELECT lp.*, l.id as _loadId, l.warehouseId, l.courier, l.docket, l.importedBy, l.importedAt, l.closedAt
       FROM "LoadProduct" lp
       JOIN "Load" l ON l.id = lp.loadId
       WHERE l.storeId=? AND (lp.productId LIKE ? OR lp.productName LIKE ? OR lp.barcode LIKE ?)
       ORDER BY l.importedAt DESC LIMIT 50`,
      [req.storeId!, like, like, like]
    );
    return res.json({ success: true, data: rows.rows });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const lRes = await query(
      `SELECT * FROM "Load" l WHERE l.id=? AND l.storeId=?`,
      [req.params.id, req.storeId!]
    );
    if (!lRes.rows[0]) return res.status(404).json({ success: false, error: 'Load not found' });
    const pRes = await query(`SELECT * FROM "LoadProduct" WHERE loadId=?`, [req.params.id]);
    return res.json({ success: true, data: { ...mapLoad(lRes.rows[0]), products: pRes.rows } });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

router.post('/import', upload.single('file'), async (req: AuthRequest, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, error: 'No file uploaded' });
    const rows = parseInwardCsv(req.file.buffer);
    const meta = aggregateLoad(rows);
    const sid = req.storeId!;

    await query(
      `INSERT INTO "Load"(id,storeId,warehouseId,courier,docket,boxes,totalMrp,totalCtc,importedBy,importedAt)
       VALUES(?,?,?,?,?,?,?,?,?,datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         warehouseId=excluded.warehouseId, courier=excluded.courier, docket=excluded.docket,
         boxes=excluded.boxes, totalMrp=excluded.totalMrp, totalCtc=excluded.totalCtc,
         importedBy=excluded.importedBy, importedAt=datetime('now')`,
      [meta.loadId, sid, meta.warehouseId, meta.courier, meta.docket, meta.boxes, meta.totalMrp, meta.totalCtc, req.user!.name]
    );

    await query(`DELETE FROM "LoadProduct" WHERE loadId=?`, [meta.loadId]);
    for (const r of rows) {
      await query(
        `INSERT INTO "LoadProduct"(id,loadId,productId,productName,brandId,mrp,ctc,discount,quantity,barcode,stockType,poId,cgst,sgst,igst,hsnCode,age,gender,color,productType,boxId)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [uid(), meta.loadId, r.productID, r.productname, r.brandID || null,
         parseFloat(r.mrp || '0'), parseFloat(r.ctc || '0'), parseFloat(r.discount || '0'),
         parseInt(r.quantity || '1', 10), r.barcode || null, r.stockType || null, r.poid || null,
         parseFloat(r.cgst || '0'), parseFloat(r.sgst || '0'), parseFloat(r.igst || '0'),
         r.hsnCode || null, r.age ? parseInt(r.age, 10) : null,
         r.gender || null, r.color || null, r.productType || null, r.boxID || null]
      );
    }

    const lRes = await query(`SELECT * FROM "Load" WHERE id=?`, [meta.loadId]);
    return res.json({ success: true, data: { load: mapLoad(lRes.rows[0]), productCount: rows.length } });
  } catch (err) {
    return res.status(400).json({ success: false, error: String(err) });
  }
});

router.patch('/:id', async (req: AuthRequest, res) => {
  try {
    const { comment, close } = req.body;
    if (comment !== undefined) {
      await query(`UPDATE "Load" SET comment=? WHERE id=? AND storeId=?`, [comment, req.params.id, req.storeId!]);
    }
    if (close) {
      await query(`UPDATE "Load" SET closedAt=datetime('now') WHERE id=? AND storeId=?`, [req.params.id, req.storeId!]);
    }
    const result = await query(`SELECT * FROM "Load" WHERE id=?`, [req.params.id]);
    return res.json({ success: true, data: mapLoad(result.rows[0]) });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// POST /api/loads/:id/scan  — scan a product by productId or barcode
router.post('/:id/scan', async (req: AuthRequest, res) => {
  try {
    const { code } = req.body; // barcode, productId, or fcId
    if (!code) return res.status(400).json({ success: false, error: 'code required' });
    // Optional bulk quantity: scan one box/bundle and count many pieces at once (e.g. 200 gift wrap sheets)
    const qty = req.body.qty === undefined ? 1 : Number(req.body.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 5000) {
      return res.status(400).json({ success: false, error: 'Quantity must be a whole number from 1 to 5000' });
    }

    // Fetch ALL rows for this productId/barcode in the load.
    // Same product may appear in multiple rows (different box IDs, same qty each).
    // We must distribute scans across rows rather than stacking on the first one.
    const found = await query(
      `SELECT * FROM "LoadProduct" WHERE loadId=? AND (productId=? OR barcode=?) ORDER BY scannedQty ASC, id ASC`,
      [req.params.id, code, code]
    );
    if (!found.rows.length) {
      return res.status(404).json({ success: false, error: `Product "${code}" not found in this load` });
    }

    // Fill rows that still have room first; anything left over goes on the first row as excess.
    const rows: any[] = found.rows;
    const add = new Map<string, number>();
    let left = qty;
    for (const r of rows) {
      if (left <= 0) break;
      const room = Math.max(0, r.quantity - (r.scannedQty ?? 0));
      const take = Math.min(room, left);
      if (take > 0) { add.set(r.id, take); left -= take; }
    }
    if (left > 0) add.set(rows[0].id, (add.get(rows[0].id) ?? 0) + left);

    for (const r of rows) {
      const n = add.get(r.id);
      if (!n) continue;
      await query(
        `UPDATE "LoadProduct" SET scannedQty=?, scannedBy=?, scannedAt=datetime('now') WHERE id=?`,
        [(r.scannedQty ?? 0) + n, req.user!.name, r.id]
      );
    }
    const touched = rows.find(r => add.has(r.id))!;
    const updated = await query(`SELECT * FROM "LoadProduct" WHERE id=?`, [touched.id]);
    const tot = await query(
      `SELECT COALESCE(SUM(scannedQty),0) AS scanned, COALESCE(SUM(quantity),0) AS ordered FROM "LoadProduct" WHERE loadId=? AND (productId=? OR barcode=?)`,
      [req.params.id, code, code]
    );
    return res.json({ success: true, data: updated.rows[0], added: qty, totalScanned: tot.rows[0].scanned, totalOrdered: tot.rows[0].ordered });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// PATCH /api/loads/:id/products/:rowId — set the exact scanned count for one row (type it in, or "mark all")
router.patch('/:id/products/:rowId', async (req: AuthRequest, res) => {
  try {
    const n = Number(req.body.scannedQty);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      return res.status(400).json({ success: false, error: 'Scanned count must be a whole number, 0 or more' });
    }
    const own = await query(`SELECT id FROM "Load" WHERE id=? AND storeId=?`, [req.params.id, req.storeId!]);
    if (!own.rows.length) return res.status(404).json({ success: false, error: 'Load not found' });
    const row = await query(`SELECT id FROM "LoadProduct" WHERE id=? AND loadId=?`, [req.params.rowId, req.params.id]);
    if (!row.rows.length) return res.status(404).json({ success: false, error: 'Row not found' });
    if (n === 0) {
      await query(`UPDATE "LoadProduct" SET scannedQty=0, scannedBy=NULL, scannedAt=NULL WHERE id=?`, [req.params.rowId]);
    } else {
      await query(`UPDATE "LoadProduct" SET scannedQty=?, scannedBy=?, scannedAt=datetime('now') WHERE id=?`, [n, req.user!.name, req.params.rowId]);
    }
    const updated = await query(`SELECT * FROM "LoadProduct" WHERE id=?`, [req.params.rowId]);
    return res.json({ success: true, data: updated.rows[0] });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// POST /api/loads/:id/scan/reset — reset all scanned quantities
router.post('/:id/scan/reset', async (req: AuthRequest, res) => {
  try {
    await query(
      `UPDATE "LoadProduct" SET scannedQty=0, scannedBy=NULL, scannedAt=NULL WHERE loadId=?`,
      [req.params.id]
    );
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

router.delete('/:id', async (req: AuthRequest, res) => {
  try {
    await query(`DELETE FROM "Load" WHERE id=? AND storeId=?`, [req.params.id, req.storeId!]);
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

function mapLoad(l: any) {
  return {
    ...l,
    loadId: l.id,
    importDate: l.importedAt,
    closeDate: l.closedAt,
    _count: { products: l._count_products ?? 0 },
  };
}

export default router;
