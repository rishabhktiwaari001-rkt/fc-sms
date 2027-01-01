import { Router } from 'express';
import { authenticate, storeScope, requireRole, AuthRequest } from '../middleware/auth';
import { query, uid } from '../lib/db';

const router = Router();
router.use(authenticate, storeScope);

// ── helpers ───────────────────────────────────────────────────────────────────
function denomTotal(e: any) {
  return (
    (e.d2000 || 0) * 2000 +
    (e.d500  || 0) * 500  +
    (e.d200  || 0) * 200  +
    (e.d100  || 0) * 100  +
    (e.d50   || 0) * 50   +
    (e.d20   || 0) * 20   +
    (e.d10   || 0) * 10   +
    (e.d5    || 0) * 5    +
    (e.d2    || 0) * 2    +
    (e.d1    || 0) * 1
  );
}

// Expected cash in the drawer at close (book figure): opening + cash sales + manual-bill cash
// − cash refunds ± approved adjustment − bank deposit.
function cashInHand(e: any) {
  return (e.openingCash || 0) + (e.cbCash || 0) + (e.mbCash || 0)
    - (e.refundsCash || 0) + (e.adjustAmount || 0) - (e.depositAmount || 0);
}

// ── per-store settings (approvers + tolerances), kept in RetailKV ─────────────
interface CashSettings { approvers: string[]; flagTol: number; blockTol: number }
const DEFAULT_SETTINGS: CashSettings = { approvers: ['Owner'], flagTol: 10, blockTol: 50 };

async function getSettings(storeId: string): Promise<CashSettings> {
  try {
    const r = await query(`SELECT value FROM "RetailKV" WHERE key=?`, [`cb_settings:${storeId}`]);
    if (r.rows[0]) {
      const v = JSON.parse(r.rows[0].value);
      return {
        approvers: Array.isArray(v.approvers) && v.approvers.length ? v.approvers.map(String) : DEFAULT_SETTINGS.approvers,
        flagTol: Number.isFinite(+v.flagTol) ? +v.flagTol : DEFAULT_SETTINGS.flagTol,
        blockTol: Number.isFinite(+v.blockTol) ? +v.blockTol : DEFAULT_SETTINGS.blockTol,
      };
    }
  } catch {}
  return { ...DEFAULT_SETTINGS };
}

// Checks run only when the day is closed (auto-saved drafts are never blocked).
function validateClose(e: any, prev: any | null, s: CashSettings) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const fmt = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  const hasExplanation = !!(String(e.settlementId || '').trim() || String(e.remark || '').trim().length >= 5);

  // 1. handover
  if (prev) {
    if (e.openingCount == null) {
      errors.push('Enter the physical opening count of the drawer.');
    } else {
      const v = e.openingCount - e.openingSystem;
      if (Math.abs(v) > 0.009 && !String(e.handoverReason || '').trim()) {
        errors.push(`Opening handover differs by ${fmt(v)} — enter a variance reason.`);
      }
    }
  }

  // 2. payment modes vs POS
  const modes: [string, number, number][] = [
    ['Cash', e.cbCash || 0, e.sysCash || 0],
    ['Card', e.cbCreditCard || 0, e.sysCreditCard || 0],
    ['UPI', e.cbUpi || 0, (e.sysPinelab || 0) + (e.sysUpi || 0)],
  ];
  for (const [name, cb, sys] of modes) {
    if (sys > 0 && cb === 0 && !hasExplanation) {
      errors.push(`${name} is 0 in the cashbook but POS shows ${fmt(sys)}. Enter it, or add a settlement ID / remark.`);
    } else if (Math.abs(cb - sys) > s.blockTol && !hasExplanation) {
      errors.push(`${name} differs from POS by ${fmt(cb - sys)} (limit ${fmt(s.blockTol)}). Add a settlement ID or a remark.`);
    }
  }

  // 3. adjustments
  if (Math.abs(e.adjustAmount || 0) > 0.009) {
    if (!String(e.adjustNote || '').trim()) errors.push('Adjustment needs a note.');
    if (!String(e.adjustApprovedBy || '').trim()) errors.push('Choose who approved the adjustment (or Pending).');
    else if (e.adjustApprovedBy === 'Pending') warnings.push('Adjustment approval is still Pending.');
  }
  return { errors, warnings };
}

// Book closing of the previous entry (new formula) + its physical count
function prevClosing(prevEntry: any | null) {
  if (!prevEntry) return { expected: 0, prevDenom: 0 };
  return { expected: cashInHand(prevEntry), prevDenom: denomTotal(prevEntry) };
}

// GET /cashbook — list (optionally by month YYYY-MM)
router.get('/', async (req: AuthRequest, res) => {
  try {
    const month = req.query.month ? String(req.query.month) : null; // e.g. "2026-09"
    let rows;
    if (month) {
      rows = await query(
        `SELECT * FROM "CashbookEntry" WHERE storeId=? AND date LIKE ? ORDER BY date DESC`,
        [req.storeId!, `${month}%`]
      );
    } else {
      rows = await query(
        `SELECT * FROM "CashbookEntry" WHERE storeId=? ORDER BY date DESC LIMIT 60`,
        [req.storeId!]
      );
    }
    return res.json({ success: true, data: rows.rows });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /cashbook/today  — shortcut for today's entry
router.get('/today', async (req: AuthRequest, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const rows = await query(
      `SELECT * FROM "CashbookEntry" WHERE storeId=? AND date=?`,
      [req.storeId!, today]
    );
    return res.json({ success: true, data: rows.rows[0] ?? null });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /cashbook/settings — approvers + tolerances for this store
router.get('/settings', async (req: AuthRequest, res) => {
  return res.json({ success: true, data: await getSettings(req.storeId!) });
});

// PUT /cashbook/settings — admins only
router.put('/settings', requireRole('STORE_ADMIN', 'SUPER_ADMIN'), async (req: AuthRequest, res) => {
  try {
    const approvers = (Array.isArray(req.body.approvers) ? req.body.approvers : [])
      .map((a: any) => String(a).trim()).filter(Boolean).slice(0, 10);
    const flagTol = Math.max(0, Number(req.body.flagTol));
    const blockTol = Math.max(0, Number(req.body.blockTol));
    const value = JSON.stringify({
      approvers: approvers.length ? approvers : DEFAULT_SETTINGS.approvers,
      flagTol: Number.isFinite(flagTol) ? flagTol : DEFAULT_SETTINGS.flagTol,
      blockTol: Number.isFinite(blockTol) ? blockTol : DEFAULT_SETTINGS.blockTol,
    });
    await query(
      `INSERT INTO "RetailKV"(key, value, updatedAt) VALUES(?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updatedAt=datetime('now')`,
      [`cb_settings:${req.storeId!}`, value]
    );
    return res.json({ success: true, data: await getSettings(req.storeId!) });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /cashbook/opening?date=YYYY-MM-DD
// expected  = previous day's book closing (read-only "system expected opening")
// prevDenom = previous day's counted notes/coins (shown as a hint only)
// opening   = legacy auto value (counted, else expected) used until a physical count is entered
router.get('/opening', async (req: AuthRequest, res) => {
  try {
    const date = String(req.query.date || new Date().toISOString().slice(0, 10));
    const prev = await query(
      `SELECT * FROM "CashbookEntry" WHERE storeId=? AND date < ? ORDER BY date DESC LIMIT 1`,
      [req.storeId!, date]
    );
    const prevEntry = prev.rows[0] ?? null;
    const { expected, prevDenom } = prevClosing(prevEntry);
    const opening = prevEntry ? (prevDenom > 0 ? prevDenom : expected) : 0;
    return res.json({ success: true, data: { opening, expected, prevDenom, prevDate: prevEntry?.date ?? null, hasPrev: !!prevEntry } });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// POST /cashbook/recalculate-openings — fix stored openingCash values in sequence.
// Entries with a physical opening count keep it; others take prev count (if counted) or prev book closing.
router.post('/recalculate-openings', async (req: AuthRequest, res) => {
  try {
    const all = await query(
      `SELECT * FROM "CashbookEntry" WHERE storeId=? ORDER BY date ASC`,
      [req.storeId!]
    );
    const entries: any[] = all.rows;
    if (entries.length === 0) return res.json({ success: true, updated: 0 });

    let updated = 0;
    let prevBook = cashInHand(entries[0]);
    let prevDenom = denomTotal(entries[0]);

    for (let i = 1; i < entries.length; i++) {
      const e = entries[i];
      if (e.openingCount == null) {
        const newOpening = prevDenom > 0 ? prevDenom : prevBook;
        if (Math.abs((e.openingCash || 0) - newOpening) > 0.01) {
          await query(
            `UPDATE "CashbookEntry" SET openingCash=?, updatedAt=datetime('now') WHERE storeId=? AND date=?`,
            [newOpening, req.storeId!, e.date]
          );
          e.openingCash = newOpening;
          updated++;
        }
      }
      prevBook = cashInHand(e);
      prevDenom = denomTotal(e);
    }
    return res.json({ success: true, updated });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /cashbook/:date  — get single entry by date YYYY-MM-DD
router.get('/:date', async (req: AuthRequest, res) => {
  try {
    const rows = await query(
      `SELECT * FROM "CashbookEntry" WHERE storeId=? AND date=?`,
      [req.storeId!, req.params.date]
    );
    return res.json({ success: true, data: rows.rows[0] ?? null });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// POST /cashbook  — upsert entry for a date (status 'draft' autosaves, 'closed' is validated)
router.post('/', async (req: AuthRequest, res) => {
  try {
    const b = req.body;
    const {
      date,
      cbCash = 0, cbCreditCard = 0, cbUpi = 0, cbCreditNote = 0,
      sysCash = 0, sysCreditCard = 0, sysPinelab = 0, sysUpi = 0, sysCreditNote = 0,
      depositDate = null, depositAmount = 0, depositBank = 'HDFC BANK',
      d2000 = 0, d500 = 0, d200 = 0, d100 = 0, d50 = 0,
      d20 = 0, d10 = 0, d5 = 0, d2 = 0, d1 = 0,
      remark = null,
      handoverReason = null, posBillRef = null,
      refundsCash = 0, adjustAmount = 0, adjustNote = null, adjustApprovedBy = null,
      settlementId = null,
    } = b;
    const mbCash = Number(b.mbCash) || 0, mbUpi = Number(b.mbUpi) || 0, mbCard = Number(b.mbCard) || 0;
    const status = b.status === 'closed' ? 'closed' : 'draft';

    if (!date) return res.status(400).json({ success: false, error: 'date required (YYYY-MM-DD)' });

    // manual-bill total: split fields win; legacy single field kept when none are used
    const mbSum = mbCash + mbUpi + mbCard;
    const cbManualBill = mbSum > 0 ? mbSum : (Number(b.cbManualBill) || 0);

    // system expected opening is always computed here, never trusted from the client
    const prevRow = await query(
      `SELECT * FROM "CashbookEntry" WHERE storeId=? AND date < ? ORDER BY date DESC LIMIT 1`,
      [req.storeId!, date]
    );
    const prev = prevRow.rows[0] ?? null;
    const openingSystem = prev ? cashInHand(prev) : 0;
    const openingCount = b.openingCount === null || b.openingCount === undefined || b.openingCount === ''
      ? null : Number(b.openingCount);
    const openingCash = openingCount !== null ? openingCount : (Number(b.openingCash) || 0);

    const entry = {
      date, openingCash, openingSystem, openingCount, handoverReason,
      cbCash, cbCreditCard, cbUpi, cbManualBill, cbCreditNote,
      sysCash, sysCreditCard, sysPinelab, sysUpi, sysCreditNote,
      mbCash, mbUpi, mbCard, posBillRef,
      refundsCash, adjustAmount, adjustNote, adjustApprovedBy, settlementId,
      depositDate, depositAmount, depositBank, remark,
    };

    let warnings: string[] = [];
    if (status === 'closed') {
      const settings = await getSettings(req.storeId!);
      const v = validateClose(entry, prev, settings);
      if (v.errors.length) {
        return res.status(422).json({ success: false, error: v.errors[0], errors: v.errors });
      }
      warnings = v.warnings;
    }

    const id = uid();
    const user = (req as any).user?.name ?? '';

    await query(
      `INSERT INTO "CashbookEntry"(
        id,storeId,date,openingCash,openingSystem,openingCount,handoverReason,
        cbCash,cbCreditCard,cbUpi,cbManualBill,cbCreditNote,
        sysCash,sysCreditCard,sysPinelab,sysUpi,sysCreditNote,
        mbCash,mbUpi,mbCard,posBillRef,
        refundsCash,adjustAmount,adjustNote,adjustApprovedBy,settlementId,
        depositDate,depositAmount,depositBank,
        d2000,d500,d200,d100,d50,d20,d10,d5,d2,d1,
        remark,status,createdBy
      ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(storeId,date) DO UPDATE SET
        openingCash=excluded.openingCash, openingSystem=excluded.openingSystem,
        openingCount=excluded.openingCount, handoverReason=excluded.handoverReason,
        cbCash=excluded.cbCash, cbCreditCard=excluded.cbCreditCard,
        cbUpi=excluded.cbUpi, cbManualBill=excluded.cbManualBill,
        cbCreditNote=excluded.cbCreditNote,
        sysCash=excluded.sysCash, sysCreditCard=excluded.sysCreditCard,
        sysPinelab=excluded.sysPinelab, sysUpi=excluded.sysUpi,
        sysCreditNote=excluded.sysCreditNote,
        mbCash=excluded.mbCash, mbUpi=excluded.mbUpi, mbCard=excluded.mbCard,
        posBillRef=excluded.posBillRef,
        refundsCash=excluded.refundsCash, adjustAmount=excluded.adjustAmount,
        adjustNote=excluded.adjustNote, adjustApprovedBy=excluded.adjustApprovedBy,
        settlementId=excluded.settlementId,
        depositDate=excluded.depositDate, depositAmount=excluded.depositAmount,
        depositBank=excluded.depositBank,
        d2000=excluded.d2000, d500=excluded.d500, d200=excluded.d200,
        d100=excluded.d100, d50=excluded.d50, d20=excluded.d20,
        d10=excluded.d10, d5=excluded.d5, d2=excluded.d2, d1=excluded.d1,
        remark=excluded.remark, status=excluded.status, updatedAt=datetime('now')`,
      [
        id, req.storeId!, date, openingCash, openingSystem, openingCount, handoverReason,
        cbCash, cbCreditCard, cbUpi, cbManualBill, cbCreditNote,
        sysCash, sysCreditCard, sysPinelab, sysUpi, sysCreditNote,
        mbCash, mbUpi, mbCard, posBillRef,
        refundsCash, adjustAmount, adjustNote, adjustApprovedBy, settlementId,
        depositDate, depositAmount, depositBank,
        d2000, d500, d200, d100, d50, d20, d10, d5, d2, d1,
        remark, status, user,
      ]
    );

    const saved = await query(
      `SELECT * FROM "CashbookEntry" WHERE storeId=? AND date=?`,
      [req.storeId!, date]
    );
    return res.json({ success: true, data: saved.rows[0], warnings });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

// GET /cashbook/summary/monthly?year=2026 — month-wise totals
router.get('/summary/monthly', async (req: AuthRequest, res) => {
  try {
    const year = String(req.query.year || new Date().getFullYear());
    const rows = await query(
      `SELECT
        substr(date,1,7) AS month,
        COUNT(*) AS days,
        SUM(cbCash+cbCreditCard+cbUpi+cbManualBill-cbCreditNote) AS cbTotal,
        SUM(sysCash+sysCreditCard+sysPinelab+sysUpi-sysCreditNote) AS sysTotal,
        SUM(depositAmount) AS deposits
       FROM "CashbookEntry"
       WHERE storeId=? AND date LIKE ?
       GROUP BY substr(date,1,7)
       ORDER BY month DESC`,
      [req.storeId!, `${year}%`]
    );
    return res.json({ success: true, data: rows.rows });
  } catch (err) {
    return res.status(500).json({ success: false, error: String(err) });
  }
});

export default router;
