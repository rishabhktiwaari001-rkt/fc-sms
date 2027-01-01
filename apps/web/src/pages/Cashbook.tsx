import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../lib/api';
import * as XLSX from 'xlsx';
import { getUser } from '../lib/auth';

// ── Types ─────────────────────────────────────────────────────────────────────
interface CashbookEntry {
  id: string; date: string; openingCash: number;
  cbCash: number; cbCreditCard: number; cbUpi: number; cbManualBill: number; cbCreditNote: number;
  sysCash: number; sysCreditCard: number; sysPinelab: number; sysUpi: number; sysCreditNote: number;
  depositDate: string | null; depositAmount: number; depositBank: string;
  d2000: number; d500: number; d200: number; d100: number; d50: number;
  d20: number; d10: number; d5: number; d2: number; d1: number;
  remark: string | null; updatedAt: string;
  openingSystem: number; openingCount: number | null; handoverReason: string | null;
  mbCash: number; mbUpi: number; mbCard: number; posBillRef: string | null;
  refundsCash: number; adjustAmount: number; adjustNote: string | null; adjustApprovedBy: string | null;
  settlementId: string | null; status: 'draft' | 'closed';
}
interface CashSettings { approvers: string[]; flagTol: number; blockTol: number }

type DenomKey = 'd2000'|'d500'|'d200'|'d100'|'d50'|'d20'|'d10'|'d5'|'d2'|'d1';
const DENOMS: { key: DenomKey; value: number }[] = [
  { key:'d2000', value:2000 }, { key:'d500', value:500 }, { key:'d200', value:200 },
  { key:'d100', value:100  }, { key:'d50',  value:50  }, { key:'d20',  value:20  },
  { key:'d10',  value:10   }, { key:'d5',   value:5   }, { key:'d2',   value:2   },
  { key:'d1',   value:1    },
];

// ── Helpers ───────────────────────────────────────────────────────────────────
function today() { return new Date().toISOString().slice(0, 10); }
function fmtRs(n: number) { return `₹${Number(n||0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
function fmtDate(d: string) { return d ? new Date(d).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }) : '—'; }
function denomTotal(e: Partial<CashbookEntry>) {
  return DENOMS.reduce((s, { key, value }) => s + (Number(e[key])||0) * value, 0);
}
function mbSum(e: Partial<CashbookEntry>) {
  return (Number(e.mbCash)||0) + (Number(e.mbUpi)||0) + (Number(e.mbCard)||0);
}
// Manual bills: split fields win; the legacy single field is used for older entries
function manualTotal(e: Partial<CashbookEntry>) { return mbSum(e) > 0 ? mbSum(e) : (Number(e.cbManualBill)||0); }
function cbTotal(e: Partial<CashbookEntry>) {
  return (Number(e.cbCash)||0) + (Number(e.cbCreditCard)||0) + (Number(e.cbUpi)||0) + manualTotal(e) - (Number(e.cbCreditNote)||0);
}
// Book closing cash: opening + cash sales + manual-bill cash − cash refunds ± adjustment − deposit
function bookClosing(e: Partial<CashbookEntry>) {
  return (Number(e.openingCash)||0) + (Number(e.cbCash)||0) + (Number(e.mbCash)||0)
    - (Number(e.refundsCash)||0) + (Number(e.adjustAmount)||0) - (Number(e.depositAmount)||0);
}
// Mode-wise variance against POS (manual bills are kept out of the POS comparison)
function cashVar(e: Partial<CashbookEntry>) { return (Number(e.cbCash)||0) - (Number(e.sysCash)||0); }
function upiVar(e: Partial<CashbookEntry>)  { return (Number(e.cbUpi)||0) - ((Number(e.sysPinelab)||0) + (Number(e.sysUpi)||0)); }
function cardVar(e: Partial<CashbookEntry>) { return (Number(e.cbCreditCard)||0) - (Number(e.sysCreditCard)||0); }
function handoverVar(e: Partial<CashbookEntry>) {
  return e.openingCount == null ? null : (Number(e.openingCount)||0) - (Number(e.openingSystem)||0);
}
function sysTotal(e: Partial<CashbookEntry>) {
  return (Number(e.sysCash)||0) + (Number(e.sysCreditCard)||0) + (Number(e.sysPinelab)||0) + (Number(e.sysUpi)||0) - (Number(e.sysCreditNote)||0);
}
// Total difference: POS modes only when manual bills are split out; legacy rows keep the old formula
function diffOf(e: Partial<CashbookEntry>) {
  return mbSum(e) > 0 ? cashVar(e) + upiVar(e) + cardVar(e) - ((Number(e.cbCreditNote)||0) - (Number(e.sysCreditNote)||0))
                      : cbTotal(e) - sysTotal(e);
}

type FormState = Omit<CashbookEntry, 'id'|'updatedAt'>;
function emptyForm(date = today(), opening = 0): FormState {
  return {
    date, openingCash: opening,
    cbCash:0, cbCreditCard:0, cbUpi:0, cbManualBill:0, cbCreditNote:0,
    sysCash:0, sysCreditCard:0, sysPinelab:0, sysUpi:0, sysCreditNote:0,
    depositDate:null, depositAmount:0, depositBank:'HDFC BANK',
    d2000:0, d500:0, d200:0, d100:0, d50:0, d20:0, d10:0, d5:0, d2:0, d1:0,
    remark: null,
    openingSystem: 0, openingCount: null, handoverReason: null,
    mbCash:0, mbUpi:0, mbCard:0, posBillRef: null,
    refundsCash:0, adjustAmount:0, adjustNote: null, adjustApprovedBy: null,
    settlementId: null, status: 'draft',
  };
}

// ── Input helper ──────────────────────────────────────────────────────────────
function NumInput({ label, value, onChange, small }: { label: string; value: number; onChange: (v: number) => void; small?: boolean }) {
  return (
    <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
      <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>{label}</label>
      <input
        type="number" min={0} step="0.01"
        value={value || ''}
        onChange={e => onChange(parseFloat(e.target.value)||0)}
        style={{
          padding: small ? '4px 8px' : '6px 10px',
          fontSize: small ? 13 : 14,
          border:'1px solid var(--border)', borderRadius:6,
          background:'var(--bg1)', color:'var(--text1)', outline:'none',
          width: small ? 80 : '100%',
        }}
      />
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function Cashbook() {
  const [activeDate, setActiveDate] = useState(today());
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string|null>(null);
  const [history, setHistory] = useState<CashbookEntry[]>([]);
  const [historyMonth, setHistoryMonth] = useState(today().slice(0,7));
  const [histLoading, setHistLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [tab, setTab] = useState<'entry'|'history'>('entry');
  const [autoOpening, setAutoOpening] = useState(0);
  const [openingInfo, setOpeningInfo] = useState<{ expected: number; prevDenom: number; hasPrev: boolean; prevDate: string | null }>({ expected: 0, prevDenom: 0, hasPrev: false, prevDate: null });
  const [settings, setSettings] = useState<CashSettings>({ approvers: ['Owner'], flagTol: 10, blockTol: 50 });
  const [showSettings, setShowSettings] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState({ approvers: 'Owner', flagTol: '10', blockTol: '50' });
  const [closeErrors, setCloseErrors] = useState<string[]>([]);
  const [closeWarnings, setCloseWarnings] = useState<string[]>([]);
  const isAdmin = ['STORE_ADMIN', 'SUPER_ADMIN'].includes((getUser() as any)?.role);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle'|'pending'|'saving'|'saved'|'error'>('idle');
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const isLoadingRef = useRef(false);

  // Load entry for selected date
  const loadEntry = useCallback(async (date: string) => {
    setError(null); setSaved(false); setAutoSaveStatus('idle');
    isLoadingRef.current = true;
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    try {
      const entryRes = await api.get(`/cashbook/${date}`);
      const entry: CashbookEntry | null = entryRes.data.data;
      const openRes = await api.get(`/cashbook/opening?date=${date}`);
      const od = openRes.data.data ?? {};
      const opening: number = od.opening ?? 0;
      setAutoOpening(opening);
      setOpeningInfo({ expected: od.expected ?? 0, prevDenom: od.prevDenom ?? 0, hasPrev: !!od.hasPrev, prevDate: od.prevDate ?? null });
      setCloseErrors([]); setCloseWarnings([]);

      if (entry) {
        // A physical opening count wins; legacy entries fall back to the freshly calculated opening.
        setForm({ ...emptyForm(date, opening), ...entry, openingCash: entry.openingCount != null ? entry.openingCount : opening,
                  openingSystem: od.expected ?? 0 });
      } else {
        setForm({ ...emptyForm(date, opening), openingSystem: od.expected ?? 0 });
      }
    } catch {
      setForm(emptyForm(date));
      setAutoOpening(0);
    } finally {
      // small delay so the form useEffect doesn't fire on initial load
      setTimeout(() => { isLoadingRef.current = false; }, 300);
    }
  }, []);

  useEffect(() => { loadEntry(activeDate); }, [activeDate, loadEntry]);

  // Per-store approvers + tolerances
  useEffect(() => {
    api.get('/cashbook/settings').then(r => {
      const d: CashSettings = r.data.data;
      setSettings(d);
      setSettingsDraft({ approvers: d.approvers.join(', '), flagTol: String(d.flagTol), blockTol: String(d.blockTol) });
    }).catch(() => {});
  }, []);

  // Load history
  const loadHistory = useCallback(async (month: string) => {
    setHistLoading(true);
    try {
      const res = await api.get(`/cashbook?month=${month}`);
      setHistory(res.data.data ?? []);
    } catch { setHistory([]); }
    finally { setHistLoading(false); }
  }, []);

  useEffect(() => { if (tab === 'history') loadHistory(historyMonth); }, [tab, historyMonth, loadHistory]);

  // ── Auto-save: debounce 1.5s after any form change ────────────────────────
  useEffect(() => {
    if (isLoadingRef.current) return;
    if (tab !== 'entry') return;
    if (form.status === 'closed') return; // a closed day is only re-saved after an edit re-opens it
    setAutoSaveStatus('pending');
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(async () => {
      setAutoSaveStatus('saving');
      try {
        await api.post('/cashbook', { ...form, status: 'draft' });
        setAutoSaveStatus('saved');
        setSaved(true);
        setTimeout(() => setAutoSaveStatus('idle'), 2500);
      } catch {
        setAutoSaveStatus('error');
      }
    }, 1500);
    return () => { if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  function setField<K extends keyof FormState>(key: K, val: FormState[K]) {
    // any edit re-opens a closed day as a draft until it is closed again
    setForm(f => ({ ...f, [key]: val, status: 'draft' }));
    setSaved(false); setCloseErrors([]); setCloseWarnings([]);
  }
  function setOpeningCount(v: number | null) {
    setForm(f => ({ ...f, openingCount: v, openingCash: v != null ? v : autoOpening, status: 'draft' }));
    setSaved(false); setCloseErrors([]);
  }

  async function handleCloseDay() {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    setSaving(true); setError(null); setCloseErrors([]); setCloseWarnings([]); setAutoSaveStatus('saving');
    try {
      const r = await api.post('/cashbook', { ...form, status: 'closed' });
      setForm(f => ({ ...f, status: 'closed' }));
      setCloseWarnings(r.data.warnings ?? []);
      setSaved(true); setAutoSaveStatus('saved');
      setTimeout(() => setAutoSaveStatus('idle'), 2500);
    } catch (e: any) {
      const errs: string[] = e?.response?.data?.errors ?? [e?.response?.data?.error ?? 'Could not close the day'];
      setCloseErrors(errs); setAutoSaveStatus('idle');
    } finally { setSaving(false); }
  }

  async function saveSettings() {
    try {
      const r = await api.put('/cashbook/settings', {
        approvers: settingsDraft.approvers.split(',').map(x => x.trim()).filter(Boolean),
        flagTol: parseFloat(settingsDraft.flagTol) || 0,
        blockTol: parseFloat(settingsDraft.blockTol) || 0,
      });
      setSettings(r.data.data); setShowSettings(false);
    } catch (e: any) { setError(e?.response?.data?.error ?? 'Could not save settings'); }
  }

  async function handleSave() {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    setSaving(true); setError(null); setSaved(false); setAutoSaveStatus('saving');
    try {
      await api.post('/cashbook', { ...form, status: 'draft' });
      setSaved(true); setAutoSaveStatus('saved');
      setTimeout(() => setAutoSaveStatus('idle'), 2500);
    } catch (e: any) {
      setError(e?.response?.data?.error ?? 'Save failed');
      setAutoSaveStatus('error');
    } finally { setSaving(false); }
  }

  // Computed values
  const cb  = cbTotal(form);
  const sys = sysTotal(form);
  const diff = diffOf(form);
  const denomCash = denomTotal(form);
  const closingCash = bookClosing(form);
  const posDiff = diffOf(form);
  const hVar = handoverVar(form);
  const flag = (v: number) => Math.abs(v) > settings.flagTol;

  // Section header style
  const sectionHead = (color = '#1d4ed8') => ({
    fontSize: 12, fontWeight: 700, letterSpacing: 1, color, textTransform: 'uppercase' as const,
    padding: '8px 0 6px', borderBottom: `2px solid ${color}22`, marginBottom: 10,
  });

  const card = { background:'var(--bg1)', border:'1px solid var(--border)', borderRadius:10, padding:16, marginBottom:16 };

  // ── Excel download ──────────────────────────────────────────────────────────
  const downloadExcel = () => {
    if (!history.length) return;
    const sortedAsc = [...history].sort((a, b) => a.date.localeCompare(b.date));
    const rows = sortedAsc.map((e, idx) => {
      const cb_ = cbTotal(e), sys_ = sysTotal(e);
      const closing_ = bookClosing(e);
      const hv_ = handoverVar(e);
      const variance = hv_ !== null ? hv_ : (idx > 0 ? Number(e.openingCash||0) - bookClosing(sortedAsc[idx-1]) : null);
      return {
        'Date': e.date,
        'Opening Cash': Number(e.openingCash||0),
        'System Expected Opening': e.openingCount != null ? Number(e.openingSystem||0) : '',
        'Physical Opening Count': e.openingCount != null ? Number(e.openingCount) : '',
        'Opening Variance': variance ?? '',
        'Variance Reason': e.handoverReason || '',
        'CB Cash': Number(e.cbCash||0),
        'CB Credit Card': Number(e.cbCreditCard||0),
        'CB UPI': Number(e.cbUpi||0),
        'CB Manual Bill': manualTotal(e),
        'Manual Bill Cash': Number(e.mbCash||0),
        'Manual Bill UPI': Number(e.mbUpi||0),
        'Manual Bill Card': Number(e.mbCard||0),
        'POS Bill Ref': e.posBillRef || '',
        'CB Credit Note': Number(e.cbCreditNote||0),
        'CB Total': cb_,
        'Sys Cash': Number(e.sysCash||0),
        'Sys Credit Card': Number(e.sysCreditCard||0),
        'Sys Pinelab': Number(e.sysPinelab||0),
        'Sys UPI': Number(e.sysUpi||0),
        'Sys Credit Note': Number(e.sysCreditNote||0),
        'Sys Total': sys_,
        'Diff (CB-Sys)': diffOf(e),
        'Cash Var': cashVar(e),
        'UPI Var': upiVar(e),
        'Card Var': cardVar(e),
        'Customer Refunds (Cash)': Number(e.refundsCash||0),
        'Adjustment (+/-)': Number(e.adjustAmount||0),
        'Adjustment Note': e.adjustNote || '',
        'Adjustment Approved By': e.adjustApprovedBy || '',
        'Settlement ID': e.settlementId || '',
        'Deposit Amount': Number(e.depositAmount||0),
        'Deposit Bank': e.depositBank || '',
        'Deposit Date': e.depositDate || '',
        'Cash in Hand': closing_,
        'Status': e.status === 'draft' ? 'Draft' : 'Closed',
        'Remark': e.remark || '',
      };
    });
    rows.push({
      'Date': 'MONTH TOTAL',
      'Opening Cash': '' as any,
      'System Expected Opening': '' as any,
      'Physical Opening Count': '' as any,
      'Opening Variance': sortedAsc.reduce((s,e,i)=>{ const hv=handoverVar(e); return s + (hv !== null ? hv : (i>0 ? Number(e.openingCash||0) - bookClosing(sortedAsc[i-1]) : 0)); },0),
      'Variance Reason': '' as any,
      'CB Cash': history.reduce((s,e)=>s+Number(e.cbCash||0),0),
      'CB Credit Card': history.reduce((s,e)=>s+Number(e.cbCreditCard||0),0),
      'CB UPI': history.reduce((s,e)=>s+Number(e.cbUpi||0),0),
      'CB Manual Bill': history.reduce((s,e)=>s+manualTotal(e),0),
      'Manual Bill Cash': history.reduce((s,e)=>s+Number(e.mbCash||0),0),
      'Manual Bill UPI': history.reduce((s,e)=>s+Number(e.mbUpi||0),0),
      'Manual Bill Card': history.reduce((s,e)=>s+Number(e.mbCard||0),0),
      'POS Bill Ref': '' as any,
      'CB Credit Note': history.reduce((s,e)=>s+Number(e.cbCreditNote||0),0),
      'CB Total': history.reduce((s,e)=>s+cbTotal(e),0),
      'Sys Cash': history.reduce((s,e)=>s+Number(e.sysCash||0),0),
      'Sys Credit Card': history.reduce((s,e)=>s+Number(e.sysCreditCard||0),0),
      'Sys Pinelab': history.reduce((s,e)=>s+Number(e.sysPinelab||0),0),
      'Sys UPI': history.reduce((s,e)=>s+Number(e.sysUpi||0),0),
      'Sys Credit Note': history.reduce((s,e)=>s+Number(e.sysCreditNote||0),0),
      'Sys Total': history.reduce((s,e)=>s+sysTotal(e),0),
      'Diff (CB-Sys)': history.reduce((s,e)=>s+diffOf(e),0),
      'Cash Var': history.reduce((s,e)=>s+cashVar(e),0),
      'UPI Var': history.reduce((s,e)=>s+upiVar(e),0),
      'Card Var': history.reduce((s,e)=>s+cardVar(e),0),
      'Customer Refunds (Cash)': history.reduce((s,e)=>s+Number(e.refundsCash||0),0),
      'Adjustment (+/-)': history.reduce((s,e)=>s+Number(e.adjustAmount||0),0),
      'Adjustment Note': '', 'Adjustment Approved By': '', 'Settlement ID': '',
      'Deposit Amount': history.reduce((s,e)=>s+Number(e.depositAmount||0),0),
      'Deposit Bank': '',
      'Deposit Date': '',
      'Cash in Hand': '' as any,
      'Status': '',
      'Remark': '',
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cashbook');
    XLSX.writeFile(wb, `Cashbook_${historyMonth}.xlsx`);
  };

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      {/* ── Header ── */}
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <div className="page-title">💰 Cashbook</div>
          <div className="page-sub">Daily cash register — track, reconcile &amp; deposit</div>
        </div>
        <div style={{ display:'flex', gap:8, alignItems:'center' }}>
          <button className={`btn btn-sm ${tab==='entry'?'btn-brand':'btn-ghost'}`} onClick={() => setTab('entry')}>Today's Entry</button>
          <button className={`btn btn-sm ${tab==='history'?'btn-brand':'btn-ghost'}`} onClick={() => setTab('history')}>History</button>
        </div>
      </div>

      {/* ══════════ ENTRY TAB ══════════ */}
      {tab === 'entry' && (
        <>
          {/* Date + status */}
          <div style={{ ...card, padding:'12px 16px' }}>
            <div style={{ display:'flex', alignItems:'center', gap:16, flexWrap:'wrap' }}>
              <label style={{ fontSize:13, fontWeight:600, color:'var(--text2)' }}>Entry Date:</label>
              <input
                type="date"
                value={activeDate}
                onChange={e => { setActiveDate(e.target.value); }}
                style={{ padding:'5px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }}
              />
              <span style={{ fontSize:12, fontWeight:700, padding:'3px 10px', borderRadius:99,
                background: form.status==='closed' ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.15)',
                color: form.status==='closed' ? 'var(--green)' : '#b45309' }}>
                {form.status==='closed' ? '🔒 Day closed' : '✏️ Draft — close the day when done'}
              </span>
              {isAdmin && (
                <button className="btn btn-sm btn-ghost" style={{ marginLeft:'auto', fontSize:12 }} onClick={() => setShowSettings(v => !v)}>
                  ⚙️ Cashbook settings
                </button>
              )}
            </div>
            {showSettings && isAdmin && (
              <div style={{ marginTop:12, paddingTop:12, borderTop:'1px solid var(--border)', display:'grid', gridTemplateColumns:'2fr 1fr 1fr auto', gap:10, alignItems:'end' }}>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Approvers (comma separated)</label>
                  <input value={settingsDraft.approvers} onChange={e => setSettingsDraft(d => ({ ...d, approvers: e.target.value }))}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
                </div>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Flag a mode above ±₹</label>
                  <input type="number" value={settingsDraft.flagTol} onChange={e => setSettingsDraft(d => ({ ...d, flagTol: e.target.value }))}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
                </div>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Block close above ±₹</label>
                  <input type="number" value={settingsDraft.blockTol} onChange={e => setSettingsDraft(d => ({ ...d, blockTol: e.target.value }))}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
                </div>
                <button className="btn btn-sm btn-brand" onClick={saveSettings}>Save</button>
              </div>
            )}
          </div>

          {/* Opening cash handover */}
          <div style={card}>
            <div style={sectionHead('#0f766e')}>🤝 Opening Cash Handover</div>
            <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:14, alignItems:'end' }}>
              <div>
                <div style={{ fontSize:11, color:'var(--text2)', fontWeight:500, marginBottom:3 }}>System expected opening</div>
                <div style={{ padding:'6px 10px', borderRadius:6, background:'var(--bg2)', fontWeight:700, fontSize:15 }}>
                  {openingInfo.hasPrev ? fmtRs(form.openingSystem) : '—'}
                </div>
                <div style={{ fontSize:10, color:'var(--text2)', marginTop:3 }}>
                  {openingInfo.hasPrev ? `Closing book cash of ${fmtDate(openingInfo.prevDate || '')} · read-only` : 'First entry — no previous day'}
                </div>
              </div>
              <div>
                <NumInput label="Physical opening count (₹)" value={form.openingCount ?? 0}
                  onChange={v => setOpeningCount(v === 0 ? null : v)} />
                {openingInfo.prevDenom > 0 && (
                  <div style={{ fontSize:10, color:'var(--text2)', marginTop:3 }}>
                    Yesterday's closing count: {fmtRs(openingInfo.prevDenom)}
                  </div>
                )}
              </div>
              <div>
                <div style={{ fontSize:11, color:'var(--text2)', fontWeight:500, marginBottom:3 }}>Handover variance</div>
                <div style={{ padding:'6px 10px', borderRadius:6, fontWeight:700, fontSize:15,
                  background: hVar === null ? 'var(--bg2)' : Math.abs(hVar) < 0.01 ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)',
                  color: hVar === null ? 'var(--text2)' : Math.abs(hVar) < 0.01 ? 'var(--green)' : 'var(--red)' }}>
                  {hVar === null ? 'Enter count' : Math.abs(hVar) < 0.01 ? '✓ Matches' : `${hVar > 0 ? '+' : '−'}${fmtRs(Math.abs(hVar))}`}
                </div>
              </div>
            </div>
            {hVar !== null && Math.abs(hVar) >= 0.01 && (
              <div style={{ marginTop:10 }}>
                <label style={{ fontSize:11, color:'var(--red)', fontWeight:600 }}>Variance reason (required to close the day)</label>
                <input type="text" value={form.handoverReason ?? ''} onChange={e => setField('handoverReason', e.target.value || null)}
                  placeholder="Why does the drawer differ from the system?"
                  style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--red)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
              </div>
            )}
            <div style={{ fontSize:11, color:'var(--text2)', marginTop:8 }}>
              The day's cash is calculated from the physical count, so a shortage is recorded once and does not carry forward silently.
            </div>
          </div>

          {/* Status messages */}
          {error && (
            <div style={{ marginBottom:12, padding:'8px 14px', borderRadius:6, fontSize:13, fontWeight:500, background:'rgba(239,68,68,0.1)', color:'var(--red)', border:'1px solid rgba(239,68,68,0.25)' }}>
              ✗ {error}
            </div>
          )}
          {/* Auto-save status bar */}
          <div style={{ marginBottom:8, height:28, display:'flex', alignItems:'center', justifyContent:'flex-end' }}>
            {autoSaveStatus === 'pending' && (
              <span style={{ fontSize:12, color:'var(--text2)' }}>✏️ Unsaved changes…</span>
            )}
            {autoSaveStatus === 'saving' && (
              <span style={{ fontSize:12, color:'var(--text2)' }}>⟳ Auto-saving…</span>
            )}
            {autoSaveStatus === 'saved' && (
              <span style={{ fontSize:12, color:'var(--green)', fontWeight:600 }}>✓ Auto-saved</span>
            )}
            {autoSaveStatus === 'error' && (
              <span style={{ fontSize:12, color:'var(--red)', fontWeight:600 }}>✗ Save failed — retry manually</span>
            )}
          </div>

          {/* ── Cash Book (Manual) + System — side by side ── */}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16, marginBottom:16 }}>

            {/* MANUAL side */}
            <div style={card}>
              <div style={sectionHead('#1d4ed8')}>📒 Cash Book (Manual)</div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                <NumInput label="Cash" value={form.cbCash} onChange={v => setField('cbCash', v)} />
                <NumInput label="Credit Card" value={form.cbCreditCard} onChange={v => setField('cbCreditCard', v)} />
                <NumInput label="UPI" value={form.cbUpi} onChange={v => setField('cbUpi', v)} />
                <NumInput label="Credit Note (CN)" value={form.cbCreditNote} onChange={v => setField('cbCreditNote', v)} />
              </div>
              <div style={{ marginTop:12, padding:'10px 12px', borderRadius:8, background:'var(--bg2)', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                <span style={{ fontSize:13, fontWeight:600 }}>Total</span>
                <span style={{ fontSize:16, fontWeight:700, color:'#1d4ed8' }}>{fmtRs(cb)}</span>
              </div>
            </div>

            {/* SYSTEM side */}
            <div style={card}>
              <div style={sectionHead('#059669')}>🖥️ As Per System</div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                <NumInput label="Cash" value={form.sysCash} onChange={v => setField('sysCash', v)} />
                <NumInput label="Credit Card" value={form.sysCreditCard} onChange={v => setField('sysCreditCard', v)} />
                <NumInput label="Pinelab" value={form.sysPinelab} onChange={v => setField('sysPinelab', v)} />
                <NumInput label="HDFC UPI" value={form.sysUpi} onChange={v => setField('sysUpi', v)} />
                <NumInput label="Credit Note (CN)" value={form.sysCreditNote} onChange={v => setField('sysCreditNote', v)} />
              </div>
              <div style={{ marginTop:12, padding:'10px 12px', borderRadius:8, background:'var(--bg2)', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                <span style={{ fontSize:13, fontWeight:600 }}>Total</span>
                <span style={{ fontSize:16, fontWeight:700, color:'#059669' }}>{fmtRs(sys)}</span>
              </div>
            </div>
          </div>

          {/* ── Difference banner ── */}
          <div style={{ ...card, padding:'14px 20px', background: diff === 0 ? 'rgba(16,185,129,0.08)' : diff > 0 ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.08)', border:`1px solid ${diff===0?'rgba(16,185,129,0.3)':diff>0?'rgba(245,158,11,0.3)':'rgba(239,68,68,0.3)'}` }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <span style={{ fontSize:14, fontWeight:600 }}>
                {diff === 0 ? '✅ Books Match!' : diff > 0 ? '⚠️ Manual OVER System by' : '🔴 Manual SHORT of System by'}
              </span>
              <span style={{ fontSize:20, fontWeight:700, color: diff===0?'var(--green)':diff>0?'#d97706':'var(--red)' }}>
                {diff !== 0 && (diff > 0 ? '+' : '')}{fmtRs(Math.abs(diff))}
              </span>
            </div>
          </div>

          {/* ── Mode-wise variance ── */}
          <div style={{ display:'grid', gridTemplateColumns:'repeat(3, 1fr)', gap:10, marginBottom:16 }}>
            {[
              { label:'Cash variance', v: cashVar(form) },
              { label:'UPI variance (vs Pinelab + UPI)', v: upiVar(form) },
              { label:'Card variance', v: cardVar(form) },
            ].map(({ label, v }) => (
              <div key={label} style={{ borderRadius:8, padding:'10px 14px',
                background: flag(v) ? 'rgba(239,68,68,0.1)' : 'var(--bg2)',
                border: `1px solid ${flag(v) ? 'rgba(239,68,68,0.4)' : 'var(--border)'}` }}>
                <div style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>{label}</div>
                <div style={{ fontSize:16, fontWeight:700, color: flag(v) ? 'var(--red)' : Math.abs(v) < 0.01 ? 'var(--green)' : 'var(--text1)' }}>
                  {v > 0 ? '+' : v < 0 ? '−' : ''}{fmtRs(Math.abs(v))} {flag(v) && '⚠️'}
                </div>
              </div>
            ))}
          </div>

          {/* ── Manual bills + Adjustments ── */}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:16, marginBottom:16 }}>
            <div style={card}>
              <div style={sectionHead('#0369a1')}>🧾 Manual Bills (not yet in POS)</div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                <NumInput label="Manual bill — Cash" value={form.mbCash} onChange={v => setField('mbCash', v)} />
                <NumInput label="Manual bill — UPI" value={form.mbUpi} onChange={v => setField('mbUpi', v)} />
                <NumInput label="Manual bill — Card" value={form.mbCard} onChange={v => setField('mbCard', v)} />
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>POS bill reference (once punched)</label>
                  <input type="text" value={form.posBillRef ?? ''} onChange={e => setField('posBillRef', e.target.value || null)}
                    placeholder="Optional"
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
                </div>
              </div>
              <div style={{ fontSize:11, color:'var(--text2)', marginTop:8 }}>
                Enter manual bills only here — not in the Cash / UPI / Card fields above — so they are never counted twice.
                {manualTotal(form) > 0 && <strong> Total: {fmtRs(manualTotal(form))}</strong>}
                {mbSum(form) === 0 && (form.cbManualBill || 0) > 0 && <div style={{ color:'#b45309' }}>Older entry: single manual-bill amount {fmtRs(form.cbManualBill)} kept as is.</div>}
              </div>
            </div>
            <div style={card}>
              <div style={sectionHead('#be185d')}>↔️ Refunds &amp; Adjustments</div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                <NumInput label="Customer refunds paid in cash" value={form.refundsCash} onChange={v => setField('refundsCash', v)} />
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Cash adjustment (+ in / − out), e.g. cash → UPI swap or staff payout</label>
                  <input type="number" step="0.01" value={form.adjustAmount || ''} onChange={e => setField('adjustAmount', parseFloat(e.target.value) || 0)}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
                </div>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Adjustment note</label>
                  <input type="text" value={form.adjustNote ?? ''} onChange={e => setField('adjustNote', e.target.value || null)}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }} />
                </div>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Approved by</label>
                  <select value={form.adjustApprovedBy ?? ''} onChange={e => setField('adjustApprovedBy', e.target.value || null)}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }}>
                    <option value="">— select —</option>
                    {settings.approvers.map(a => <option key={a} value={a}>{a}</option>)}
                    <option value="Pending">Pending</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* ── Bank Deposit + Denomination — side by side ── */}
          <div style={{ display:'grid', gridTemplateColumns:'1fr 1.4fr', gap:16, marginBottom:16 }}>

            {/* Bank Deposit */}
            <div style={card}>
              <div style={sectionHead('#7c3aed')}>🏦 Bank Deposit</div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Deposit Date</label>
                  <input
                    type="date"
                    value={form.depositDate ?? ''}
                    onChange={e => setField('depositDate', e.target.value || null)}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }}
                  />
                </div>
                <NumInput label="Deposit Amount (₹)" value={form.depositAmount} onChange={v => setField('depositAmount', v)} />
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Bank Name</label>
                  <input
                    type="text"
                    value={form.depositBank}
                    onChange={e => setField('depositBank', e.target.value)}
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }}
                  />
                </div>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Settlement / batch ID (explains a POS difference)</label>
                  <input
                    type="text"
                    value={form.settlementId ?? ''}
                    onChange={e => setField('settlementId', e.target.value || null)}
                    placeholder="Optional"
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }}
                  />
                </div>
                <div>
                  <label style={{ fontSize:11, color:'var(--text2)', fontWeight:500 }}>Remark</label>
                  <input
                    type="text"
                    value={form.remark ?? ''}
                    onChange={e => setField('remark', e.target.value || null)}
                    placeholder="Optional note…"
                    style={{ display:'block', width:'100%', marginTop:4, padding:'6px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:14 }}
                  />
                </div>
              </div>
              <div style={{ marginTop:12, padding:'10px 12px', borderRadius:8, background:'var(--bg2)', fontSize:13 }}>
                <div style={{ display:'flex', justifyContent:'space-between' }}>
                  <span>Opening Cash</span><strong>{fmtRs(form.openingCash)}</strong>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', marginTop:4 }}>
                  <span>+ Cash Sales Today</span><strong>{fmtRs(form.cbCash)}</strong>
                </div>
                {(form.mbCash || 0) > 0 && (
                  <div style={{ display:'flex', justifyContent:'space-between', marginTop:4 }}>
                    <span>+ Manual-bill cash</span><strong>{fmtRs(form.mbCash)}</strong>
                  </div>
                )}
                {(form.refundsCash || 0) > 0 && (
                  <div style={{ display:'flex', justifyContent:'space-between', marginTop:4, color:'var(--red)' }}>
                    <span>− Cash refunds</span><strong>−{fmtRs(form.refundsCash)}</strong>
                  </div>
                )}
                {(form.adjustAmount || 0) !== 0 && (
                  <div style={{ display:'flex', justifyContent:'space-between', marginTop:4 }}>
                    <span>± Adjustment{form.adjustApprovedBy ? ` (${form.adjustApprovedBy})` : ''}</span><strong>{form.adjustAmount > 0 ? '+' : '−'}{fmtRs(Math.abs(form.adjustAmount))}</strong>
                  </div>
                )}
                <div style={{ display:'flex', justifyContent:'space-between', marginTop:4, color:'var(--red)' }}>
                  <span>− Deposit</span><strong>−{fmtRs(form.depositAmount)}</strong>
                </div>
                <div style={{ display:'flex', justifyContent:'space-between', marginTop:8, paddingTop:8, borderTop:'1px solid var(--border)', fontWeight:700 }}>
                  <span>Closing Cash (expected)</span><span style={{ color:'#7c3aed' }}>{fmtRs(closingCash)}</span>
                </div>
              </div>
            </div>

            {/* Denomination Counter */}
            <div style={card}>
              <div style={sectionHead('#b45309')}>🪙 Note / Coin Count</div>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:13 }}>
                <thead>
                  <tr style={{ color:'var(--text2)', fontSize:11 }}>
                    <th style={{ textAlign:'left', padding:'3px 4px', fontWeight:600 }}>Denom</th>
                    <th style={{ textAlign:'center', padding:'3px 4px', fontWeight:600 }}>Count</th>
                    <th style={{ textAlign:'right', padding:'3px 4px', fontWeight:600 }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {DENOMS.map(({ key, value }) => {
                    const count = Number(form[key]) || 0;
                    return (
                      <tr key={key} style={{ borderTop:'1px solid var(--border)' }}>
                        <td style={{ padding:'5px 4px', fontWeight:600, color:'var(--text1)' }}>₹{value}</td>
                        <td style={{ padding:'3px 4px', textAlign:'center' }}>
                          <input
                            type="number" min={0} step={1}
                            value={count || ''}
                            onChange={e => setField(key as keyof FormState, parseInt(e.target.value)||0 as any)}
                            style={{
                              width:70, textAlign:'center', padding:'3px 6px',
                              border:'1px solid var(--border)', borderRadius:5,
                              background:'var(--bg1)', color:'var(--text1)', fontSize:13,
                            }}
                          />
                        </td>
                        <td style={{ padding:'5px 4px', textAlign:'right', fontVariantNumeric:'tabular-nums', color: count>0 ? 'var(--text1)' : 'var(--text2)' }}>
                          {count > 0 ? fmtRs(count * value) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  {/* Gross count — secondary */}
                  <tr style={{ color:'var(--text2)' }}>
                    <td colSpan={2} style={{ padding:'6px 4px', fontSize:12 }}>Total Counted</td>
                    <td style={{ padding:'6px 4px', textAlign:'right', fontSize:13 }}>{fmtRs(denomCash)}</td>
                  </tr>
                  {/* Deposit deduction — shown only if deposit entered */}
                  {(form.depositAmount || 0) > 0 && (
                    <tr style={{ color:'var(--red)' }}>
                      <td colSpan={2} style={{ padding:'4px 4px', fontSize:12 }}>− Deposit</td>
                      <td style={{ padding:'4px 4px', textAlign:'right', fontSize:12, fontWeight:600 }}>
                        −{fmtRs(form.depositAmount)}
                      </td>
                    </tr>
                  )}
                  {/* PRIMARY: Cash in Hand = counted notes/coins (deposit already separate) */}
                  <tr style={{ background:'var(--bg2)', fontWeight:700, borderTop:'2px solid var(--border)' }}>
                    <td colSpan={2} style={{ padding:'8px 4px', fontSize:13 }}>💵 Cash in Hand</td>
                    <td style={{ padding:'8px 4px', textAlign:'right', fontSize:15, color:'#b45309' }}>
                      {fmtRs(denomCash)}
                    </td>
                  </tr>
                  {/* vs. Expected Closing comparison */}
                  {Math.abs(denomCash - closingCash) > 0.01 && (
                    <tr style={{ color: denomCash >= closingCash ? 'var(--green)' : 'var(--red)' }}>
                      <td colSpan={2} style={{ padding:'4px 4px', fontSize:11 }}>vs. Expected Closing</td>
                      <td style={{ padding:'4px 4px', textAlign:'right', fontSize:12, fontWeight:600 }}>
                        {denomCash >= closingCash ? '+' : ''}
                        {fmtRs(denomCash - closingCash)}
                      </td>
                    </tr>
                  )}
                  {Math.abs(denomCash - closingCash) <= 0.01 && denomCash > 0 && (
                    <tr style={{ color:'var(--green)' }}>
                      <td colSpan={2} style={{ padding:'4px 4px', fontSize:11 }}>vs. Expected Closing</td>
                      <td style={{ padding:'4px 4px', textAlign:'right', fontSize:12, fontWeight:600 }}>✓ Match</td>
                    </tr>
                  )}
                </tfoot>
              </table>
            </div>
          </div>

          {/* ── Save button (manual fallback) ── */}
          {closeErrors.length > 0 && (
            <div style={{ marginBottom:12, padding:'10px 14px', borderRadius:8, fontSize:13, background:'rgba(239,68,68,0.08)', border:'1px solid rgba(239,68,68,0.3)', color:'var(--red)' }}>
              <div style={{ fontWeight:700, marginBottom:4 }}>The day can't be closed yet:</div>
              <ul style={{ margin:0, paddingLeft:18 }}>{closeErrors.map((m, i) => <li key={i}>{m}</li>)}</ul>
            </div>
          )}
          {closeWarnings.length > 0 && (
            <div style={{ marginBottom:12, padding:'10px 14px', borderRadius:8, fontSize:13, background:'rgba(245,158,11,0.1)', border:'1px solid rgba(245,158,11,0.3)', color:'#b45309' }}>
              {closeWarnings.map((m, i) => <div key={i}>⚠️ {m}</div>)}
            </div>
          )}
          <div style={{ display:'flex', justifyContent:'flex-end', gap:10, marginBottom:24 }}>
            <button className="btn btn-ghost" disabled={saving} onClick={handleSave} style={{ fontSize:13, color:'var(--text2)' }}>
              {saving ? '⟳ Saving…' : '💾 Save draft'}
            </button>
            <button className="btn btn-brand" disabled={saving || form.status === 'closed'} onClick={handleCloseDay}>
              {form.status === 'closed' ? '🔒 Day closed' : '✔ Close day'}
            </button>
          </div>
        </>
      )}

      {/* ══════════ HISTORY TAB ══════════ */}
      {tab === 'history' && (
        <div style={card}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:14 }}>
            <div style={{ fontWeight:700, fontSize:15 }}>Past Entries</div>
            <div style={{ display:'flex', gap:8, alignItems:'center' }}>
              <button
                className="btn btn-sm btn-ghost"
                style={{ fontSize:12 }}
                disabled={recalculating}
                onClick={async () => {
                  setRecalculating(true);
                  try {
                    await api.post('/cashbook/recalculate-openings', {});
                    await loadHistory(historyMonth);
                  } finally { setRecalculating(false); }
                }}
              >
                {recalculating ? '⟳ Fixing…' : '🔄 Fix Openings'}
              </button>
              <input
                type="month"
                value={historyMonth}
                onChange={e => setHistoryMonth(e.target.value)}
                style={{ padding:'5px 10px', borderRadius:6, border:'1px solid var(--border)', background:'var(--bg1)', color:'var(--text1)', fontSize:13 }}
              />
              {history.length > 0 && (
                <button className="btn btn-sm btn-brand" style={{ fontSize:12 }} onClick={downloadExcel}>
                  ⬇️ Download Excel
                </button>
              )}
            </div>
          </div>

          {histLoading && <div className="loading">Loading…</div>}

          {!histLoading && history.length === 0 && (
            <div style={{ padding:32, textAlign:'center', color:'var(--text2)' }}>No entries for this month.</div>
          )}

          {!histLoading && history.length > 0 && (
            <>
              {/* ── Month summary strip ── */}
              {(() => {
                const totalCB      = history.reduce((s,e)=>s+cbTotal(e),0);
                const totalSys     = history.reduce((s,e)=>s+sysTotal(e),0);
                const totalDiff    = history.reduce((s,e)=>s+diffOf(e),0);
                const sortedKpi    = [...history].sort((a, b) => a.date.localeCompare(b.date));
                const mtdCash      = history.reduce((s,e)=>s+cashVar(e),0);
                const mtdUpi       = history.reduce((s,e)=>s+upiVar(e),0);
                const mtdDrawer    = sortedKpi.reduce((s,e,i)=>{
                  const hv = handoverVar(e);
                  if (hv !== null) return s + hv;
                  return i === 0 ? s : s + (Number(e.openingCash||0) - bookClosing(sortedKpi[i-1]));
                }, 0);
                const totalDeposit = history.reduce((s,e)=>s+Number(e.depositAmount||0),0);
                const totalCBCash  = history.reduce((s,e)=>s+Number(e.cbCash||0)+Number(e.mbCash||0)-Number(e.refundsCash||0)+Number(e.adjustAmount||0),0);
                // Net Cash = total CB cash collected − total deposited → expected physical cash in store this month
                const netCash      = totalCBCash - totalDeposit;
                const diffColor    = totalDiff === 0 ? 'var(--green)' : totalDiff > 0 ? '#d97706' : 'var(--red)';
                const diffLabel    = totalDiff === 0 ? '✅ Balanced' : totalDiff > 0 ? '⚠️ CB Excess' : '🔴 CB Short';
                const netColor     = netCash >= 0 ? '#b45309' : 'var(--red)';
                return (
                  <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill, minmax(148px, 1fr))', gap:10, marginBottom:16 }}>
                    {[
                      { label:'📒 CB Total Sales',  value: totalCB,      color:'#1d4ed8' },
                      { label:'🖥️ Sys Total Sales', value: totalSys,     color:'#059669' },
                      { label: diffLabel,             value: totalDiff,    color: diffColor, showSign: true },
                      { label:'🏦 Total Deposit',    value: totalDeposit, color:'#7c3aed' },
                      { label:'💵 Net Cash (Est.)',  value: netCash,      color: netColor },
                      { label:'📅 Days Entered',     value: history.length, color:'#b45309', isCount: true },
                      { label:'MTD Cash Variance',   value: mtdCash,  color: Math.abs(mtdCash) > 0.01 ? 'var(--red)' : 'var(--green)', showSign: true },
                      { label:'MTD UPI Variance',    value: mtdUpi,   color: Math.abs(mtdUpi) > 0.01 ? 'var(--red)' : 'var(--green)', showSign: true },
                      { label:'MTD Opening Drawer Variance', value: mtdDrawer, color: Math.abs(mtdDrawer) > 0.01 ? 'var(--red)' : 'var(--green)', showSign: true },
                    ].map(({ label, value, color, isCount, showSign }) => (
                      <div key={label} style={{ background:'var(--bg2)', borderRadius:8, padding:'10px 14px', borderLeft:`3px solid ${color}` }}>
                        <div style={{ fontSize:11, color:'var(--text2)', fontWeight:500, marginBottom:4 }}>{label}</div>
                        <div style={{ fontSize:16, fontWeight:700, color, fontVariantNumeric:'tabular-nums' }}>
                          {isCount ? value : `${showSign && (value as number) > 0 ? '+' : ''}${fmtRs(value as number)}`}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </>
          )}

          {!histLoading && history.length > 0 && (
            <div className="tbl-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th style={{ textAlign:'right' }}>Opening</th>
                    <th style={{ textAlign:'right' }}>CB Cash</th>
                    <th style={{ textAlign:'right' }}>CB CC</th>
                    <th style={{ textAlign:'right' }}>CB UPI</th>
                    <th style={{ textAlign:'right' }}>CB Total</th>
                    <th style={{ textAlign:'right' }}>Sys Total</th>
                    <th style={{ textAlign:'right' }}>Diff</th>
                    <th style={{ textAlign:'right' }}>Cash Var</th>
                    <th style={{ textAlign:'right' }}>UPI Var</th>
                    <th style={{ textAlign:'right' }}>Card Var</th>
                    <th style={{ textAlign:'right' }}>Deposit</th>
                    <th style={{ textAlign:'right' }}>Cash in Hand</th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    // Sort ascending by date to compute prev-day variance
                    const sortedAsc = [...history].sort((a, b) => a.date.localeCompare(b.date));
                    const varianceMap = new Map<string, number | null>();
                    sortedAsc.forEach((e, idx) => {
                      if (idx === 0) { varianceMap.set(e.date, null); return; }
                      const prev = sortedAsc[idx - 1];
                      const hv = handoverVar(e);
                      varianceMap.set(e.date, hv !== null ? hv : Number(e.openingCash||0) - bookClosing(prev));
                    });

                    return history.map(e => {
                    const cb_ = cbTotal(e), sys_ = sysTotal(e), diff_ = diffOf(e);
                    const closing_ = bookClosing(e);
                    const variance = varianceMap.get(e.date) ?? null;
                    const cv = cashVar(e), uv = upiVar(e), kv = cardVar(e);
                    const anyFlag = flag(cv) || flag(uv) || flag(kv);
                    const varCell = (v: number) => (
                      <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', fontWeight: flag(v) ? 700 : 400, color: flag(v) ? 'var(--red)' : Math.abs(v) < 0.01 ? 'var(--text2)' : 'var(--text1)' }}>
                        {Math.abs(v) < 0.01 ? '—' : `${v>0?'+':'−'}${fmtRs(Math.abs(v))}`}
                      </td>
                    );
                    return (
                      <tr key={e.id} style={{ cursor:'pointer', background: anyFlag ? 'rgba(239,68,68,0.05)' : undefined }} onClick={() => { setActiveDate(e.date); setTab('entry'); }}>
                        <td style={{ fontWeight:600 }}>{fmtDate(e.date)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', color:'var(--text2)' }}>
                          {fmtRs(Number(e.openingCash||0))}
                          {variance !== null && Math.abs(variance) > 0.01 && (
                            <div style={{
                              fontSize:10, fontWeight:700, marginTop:2, lineHeight:1.2,
                              color: variance < 0 ? 'var(--red)' : 'var(--green)',
                            }}>
                              {variance < 0 ? '↓ SHORT' : '↑ EXCESS'}&nbsp;{fmtRs(Math.abs(variance))}
                            </div>
                          )}
                          {variance !== null && Math.abs(variance) <= 0.01 && (
                            <div style={{ fontSize:10, color:'var(--green)', marginTop:2 }}>✓</div>
                          )}
                        </td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums' }}>{fmtRs(e.cbCash)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums' }}>{fmtRs(e.cbCreditCard)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums' }}>{fmtRs(e.cbUpi)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', fontWeight:700 }}>{fmtRs(cb_)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', color:'#059669' }}>{fmtRs(sys_)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', fontWeight:600, color: diff_===0 ? 'var(--green)' : diff_>0 ? '#d97706' : 'var(--red)' }}>
                          {diff_>0?'+':''}{fmtRs(diff_)}
                        </td>
                        {varCell(cv)}{varCell(uv)}{varCell(kv)}
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', color:'#7c3aed' }}>{fmtRs(e.depositAmount)}</td>
                        <td style={{ textAlign:'right', fontVariantNumeric:'tabular-nums', fontWeight:700, color:'#b45309' }}>{fmtRs(closing_)}</td>
                      </tr>
                    );
                  });
                  })()}
                </tbody>
                <tfoot>
                  <tr style={{ background:'var(--bg2)', fontWeight:700 }}>
                    <td>Month Total</td>
                    <td />
                    <td style={{ textAlign:'right' }}>{fmtRs(history.reduce((s,e)=>s+e.cbCash,0))}</td>
                    <td style={{ textAlign:'right' }}>{fmtRs(history.reduce((s,e)=>s+e.cbCreditCard,0))}</td>
                    <td style={{ textAlign:'right' }}>{fmtRs(history.reduce((s,e)=>s+e.cbUpi,0))}</td>
                    <td style={{ textAlign:'right' }}>{fmtRs(history.reduce((s,e)=>s+cbTotal(e),0))}</td>
                    <td style={{ textAlign:'right' }}>{fmtRs(history.reduce((s,e)=>s+sysTotal(e),0))}</td>
                    <td /><td /><td /><td />
                    <td style={{ textAlign:'right', color:'#7c3aed' }}>{fmtRs(history.reduce((s,e)=>s+e.depositAmount,0))}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
              <div style={{ fontSize:11, color:'var(--text2)', padding:'8px 0', textAlign:'right' }}>
                Click any row to edit that day's entry
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
