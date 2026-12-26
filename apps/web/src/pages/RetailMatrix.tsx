import React, { useState, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { api } from '../lib/api';

interface SaleRow {
  BillDate: Date;
  MonthKey: string;   // "YYYY-MM"
  MonthLabel: string; // "Apr 2026"
  SalesPerson: string;
  GSV: number;
  Quantity: number;
  InvoiceNumber: string;
  ProductName: string;
  Category: string;
  SubCategory: string;
  Week: number;
  WeekLabel: string;
  DayName: string;
  isMembership: boolean;
  ProductID: number;
}

interface StaffStat {
  rank: number;
  name: string;
  gsv: number;
  qty: number;
  bills: number;
  singleBills: number;
  avpt: number;
  aupt: number;
  singlePct: number;
}


interface LosEntry {
  id: string; store: string; date: string; customerName: string; contactNo: string;
  category: string; subCategory: string; typeLevel: string; ageGroup: string;
  gender: string; priceRange: string; requirement: string; remark: string;
  status: string; staffName: string; followUpDate: string;
}
interface DsrManualEntry { target: number; walking: number; lySale: number; scrap: number; cmp: number; }

const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function monthLabel(key: string): string {
  const [y, m] = key.split('-');
  return `${MONTH_NAMES[+m - 1]} ${y}`;
}

function parseCSV(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
  return lines.slice(1).map(line => {
    const values: string[] = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') { inQ = !inQ; }
      else if (c === ',' && !inQ) { values.push(cur.trim()); cur = ''; }
      else { cur += c; }
    }
    values.push(cur.trim());
    const row: Record<string, string> = {};
    headers.forEach((h, i) => { row[h] = values[i] ?? ''; });
    return row;
  }).filter(r => Object.values(r).some(v => v));
}

function parseDate(s: string): Date | null {
  if (!s) return null;
  // DD/MM/YYYY — 4-digit year
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) return new Date(+dmy[3], +dmy[2] - 1, +dmy[1]);
  // DD/MM/YY — 2-digit year (e.g. "01/04/26" = 1 Apr 2026)
  const dmyShort = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2})$/);
  if (dmyShort) return new Date(2000 + +dmyShort[3], +dmyShort[2] - 1, +dmyShort[1]);
  // YYYY/MM/DD
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) return new Date(+ymd[1], +ymd[2] - 1, +ymd[3]);
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function processRows(raw: Record<string, string>[]): SaleRow[] {
  const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  return raw.map(r => {
    const sp = r['SalesPerson'] || r['SalePerson'] || r['Salesperson'] || '';
    const dateStr = r['BillDate'] || r['Bill Date'] || r['Date'] || '';
    const gsv = parseFloat(r['GSV'] || '0') || 0;
    const qty = parseFloat(r['Quantity'] || r['Qty'] || '0') || 0;
    const inv = r['InvoiceNumber'] || r['Invoice'] || r['InvoiceNo'] || '';
    const prod = r['ProductName'] || r['Product'] || '';
    const cat = r['Category'] || '';
    const sub = r['SubCategory'] || r['Sub Category'] || r['Subcategory'] || '';
    const date = parseDate(dateStr);
    if (!date) return null;
    const day = date.getDate();
    const week = Math.ceil(day / 7);
    const pid = parseInt(r['ProductID'] || r['ProductId'] || r['ArticleId'] || '0') || 0;
    const isMem = /membership/i.test(prod) || cat === 'GiftCertificate';
    const mk = monthKey(date);
    return {
      BillDate: date, MonthKey: mk, MonthLabel: monthLabel(mk),
      SalesPerson: sp.trim(), GSV: gsv, Quantity: qty, ProductID: pid,
      InvoiceNumber: inv, ProductName: prod, Category: cat, SubCategory: sub,
      Week: week, WeekLabel: `Week ${week}`, DayName: DAYS[date.getDay()],
      isMembership: isMem,
    };
  }).filter(Boolean) as SaleRow[];
}

function fmtRs(n: number) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function fmtDate(d: Date) {
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}


function buildStaffStats(rows: SaleRow[]): StaffStat[] {
  const map: Record<string, { gsv: number; qty: number; invs: Set<string>; invQty: Map<string, number> }> = {};
  for (const r of rows) {
    if (!map[r.SalesPerson]) map[r.SalesPerson] = { gsv: 0, qty: 0, invs: new Set(), invQty: new Map() };
    const s = map[r.SalesPerson];
    s.gsv += r.GSV; s.qty += r.Quantity; s.invs.add(r.InvoiceNumber);
    s.invQty.set(r.InvoiceNumber, (s.invQty.get(r.InvoiceNumber) || 0) + r.Quantity);
  }
  return Object.entries(map).map(([name, s]) => {
    const bills = Math.max(s.invs.size, 1);
    const singleBills = [...s.invQty.values()].filter(q => q <= 2).length;
    return {
      rank: 0, name, gsv: s.gsv, qty: s.qty, bills, singleBills,
      avpt: Math.round(s.gsv / bills),
      aupt: Math.round((s.qty / bills) * 100) / 100,
      singlePct: Math.round((singleBills / bills) * 1000) / 10,
    };
  }).sort((a, b) => b.gsv - a.gsv).map((s, i) => ({ ...s, rank: i + 1 }));
}

export default function RetailMatrix() {
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [fileName, setFileName] = useState('');
  const [trendsMsg, setTrendsMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(0);
  const [selMonth, setSelMonth] = useState('All');
  const [selCat, setSelCat] = useState('All');
  const [selSub, setSelSub] = useState('All');
  const [transpose, setTranspose] = useState(false);


  // ── LOS Tracker tabs state ──
  const [losRows, setLosRows] = useState<LosEntry[]>(() => { try { return JSON.parse(localStorage.getItem('rm_los')||'[]'); } catch { return []; } });
  const [showLosForm, setShowLosForm] = useState(false);
  const [losForm, setLosForm] = useState<Partial<LosEntry>>({});
  const [losFilterCat, setLosFilterCat] = useState('');
  const [losFilterSub, setLosFilterSub] = useState('');
  const [losFilterDateFrom, setLosFilterDateFrom] = useState('');
  const [losFilterDateTo, setLosFilterDateTo] = useState('');
  const [losFilterAge, setLosFilterAge] = useState('');
  const [dsrManual, setDsrManual] = useState<Record<string,DsrManualEntry>>(() => { try { return JSON.parse(localStorage.getItem('rm_dsr')||'{}'); } catch { return {}; } });
  const [dsrEditing, setDsrEditing] = useState<string|null>(null);
  const [dsrEdit, setDsrEdit] = useState<Partial<DsrManualEntry>>({});
  const [dsrMonthlyTarget, setDsrMonthlyTarget] = useState<Record<string,number>>(() => { try { return JSON.parse(localStorage.getItem('rm_dsr_mt')||'{}'); } catch { return {}; } });
  const [dsrMtInput, setDsrMtInput] = useState<string>('');
  const [catTargets, setCatTargets] = useState<Record<string,{saleLy:number;qtyLy:number;target:number}>>(() => { try { return JSON.parse(localStorage.getItem('rm_cat')||'{}'); } catch { return {}; } });
  const [catEditing, setCatEditing] = useState<string|null>(null);
  const [catEditVals, setCatEditVals] = useState<Record<string,{saleLy:number;qtyLy:number;target:number}>>({});
  const [staffTargets, setStaffTargets] = useState<Record<string,{target:number;lySale:number}>>(() => { try { return JSON.parse(localStorage.getItem('rm_staff')||'{}'); } catch { return {}; } });
  const [staffEditing, setStaffEditing] = useState<string|null>(null);
  const [staffEditVals, setStaffEditVals] = useState<Record<string,{target:number;lySale:number}>>({});
  const [cmpData, setCmpData] = useState<Record<string,number>>(() => { try { return JSON.parse(localStorage.getItem('rm_cmp')||'{}'); } catch { return {}; } });
  const [cmpMonth, setCmpMonth] = useState<string>(() => { const n=new Date(); return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}`; });
  const [staffSelMonth, setStaffSelMonth] = useState<string>('All');
  const [staffViewMode, setStaffViewMode] = useState<'single'|'multi'|'drill'>('single');
  const [staffDrillStaff, setStaffDrillStaff] = useState<string>('');

  // ── Salary Sheet state ──
  const [salaryBase, setSalaryBase] = useState<Record<string,number>>(() => { try { return JSON.parse(localStorage.getItem('rm_sal_base')||'{}'); } catch { return {}; } });
  const [salaryConfig, setSalaryConfig] = useState<{wowRates:{[k:string]:number};cmpRates:{[k:string]:number};incentiveSlabs:{minPct:number;rate:number}[];workingDays:number;weekOffs:number;pin:string}>(() => {
    try { return JSON.parse(localStorage.getItem('rm_sal_cfg')||'null') || {
      wowRates:{'5000':50,'10000':100,'20000':200},
      cmpRates:{'8000000':20,'8000002':30,'8000001':50},
      incentiveSlabs:[{minPct:100,rate:0.005},{minPct:110,rate:0.006},{minPct:120,rate:0.007},{minPct:130,rate:0.008},{minPct:140,rate:0.009},{minPct:150,rate:0.01}],
      workingDays:26,weekOffs:4,pin:'1234'
    }; } catch { return {wowRates:{'5000':50,'10000':100,'20000':200},cmpRates:{'8000000':20,'8000002':30,'8000001':50},incentiveSlabs:[{minPct:100,rate:0.005},{minPct:110,rate:0.006},{minPct:120,rate:0.007},{minPct:130,rate:0.008},{minPct:140,rate:0.009},{minPct:150,rate:0.01}],workingDays:26,weekOffs:4,pin:'1234'}; }
  });
  const [salaryMonthData, setSalaryMonthData] = useState<Record<string,Record<string,{advance:number;leaves:number;arrearDays:number;daysWorked?:number;newJoiner?:boolean;overtime?:number;lateFine?:number}>>>(() => { try { return JSON.parse(localStorage.getItem('rm_sal_month')||'{}'); } catch { return {}; } });
  type SnapRow = {sp:string;base:number;target:number;sale:number;achPct:number|null;incentive:number;wow:number;cmp:number;daysWorked:number;leaves:number;advance:number;overtime:number;lateFine:number;basePay:number;gross:number;net:number};
  const [savedSalarySheets, setSavedSalarySheets] = useState<Record<string,{label:string;savedAt:string;rows:SnapRow[]}>>(() => { try { return JSON.parse(localStorage.getItem('rm_sal_snaps')||'{}'); } catch { return {}; } });
  const [viewSavedSheets, setViewSavedSheets] = useState(false);
  const [viewSavedMk, setViewSavedMk] = useState<string|null>(null);
  const [salaryShowConfig, setSalaryShowConfig] = useState(false);
  const [salaryBaseEditing, setSalaryBaseEditing] = useState(false);
  const [wowDrillSp, setWowDrillSp] = useState<string|null>(null);
  const [salaryBaseVals, setSalaryBaseVals] = useState<Record<string,number>>({});
  const [salaryCfgVals, setSalaryCfgVals] = useState<typeof salaryConfig|null>(null);
  const [salaryUnlocked, setSalaryUnlocked] = useState(false);
  const [hideBaseSal, setHideBaseSal] = useState(false);
  const [salaryPinInput, setSalaryPinInput] = useState('');
  const [salaryPinError, setSalaryPinError] = useState(false);

  const saveLosRows = (r: LosEntry[]) => { setLosRows(r); try { localStorage.setItem('rm_los',JSON.stringify(r)); } catch {} };
  const saveDsrManual = (d: Record<string,DsrManualEntry>) => { setDsrManual(d); try { localStorage.setItem('rm_dsr',JSON.stringify(d)); } catch {} kvPut('rm_dsr',d); };
  const saveDsrMonthlyTarget = (d: Record<string,number>) => { setDsrMonthlyTarget(d); try { localStorage.setItem('rm_dsr_mt',JSON.stringify(d)); } catch {} kvPut('rm_dsr_mt',d); };

  // ── Persist targets to server (so they survive across devices/browsers) ──
  const kvPut = (key: string, value: any) => {
    fetch(`/api/retail/kv/${key}`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({value}) }).catch(()=>{});
  };
  const saveCatTargets = (d: typeof catTargets) => {
    setCatTargets(d);
    try { localStorage.setItem('rm_cat',JSON.stringify(d)); } catch {}
    kvPut('rm_cat', d);
  };
  const saveStaffTargets = (d: typeof staffTargets) => {
    setStaffTargets(d);
    try { localStorage.setItem('rm_staff',JSON.stringify(d)); } catch {}
    kvPut('rm_staff', d);
  };
  const saveCmpData = (d: Record<string,number>) => { setCmpData(d); try { localStorage.setItem('rm_cmp',JSON.stringify(d)); } catch {} };
  const saveSalaryBase = (d: typeof salaryBase) => { setSalaryBase(d); try { localStorage.setItem('rm_sal_base',JSON.stringify(d)); } catch {} kvPut('rm_sal_base',d); };
  const saveSalaryConfig = (d: typeof salaryConfig) => { setSalaryConfig(d); try { localStorage.setItem('rm_sal_cfg',JSON.stringify(d)); } catch {} kvPut('rm_sal_cfg',d); };
  const saveSalaryMonthData = (d: typeof salaryMonthData) => { setSalaryMonthData(d); try { localStorage.setItem('rm_sal_month',JSON.stringify(d)); } catch {} kvPut('rm_sal_month',d); };
  const saveSalarySnapshot = (d: typeof savedSalarySheets) => { setSavedSalarySheets(d); try { localStorage.setItem('rm_sal_snaps',JSON.stringify(d)); } catch {} kvPut('rm_sal_snaps',d); };

  // ── On mount: load persisted targets from server (overwrites stale localStorage) ──
  React.useEffect(() => {
    fetch('/api/retail/kv').then(r=>r.json()).then((res: any) => {
      if (!res.success) return;
      const d = res.data || {};
      if (d.rm_cat && typeof d.rm_cat === 'object') {
        setCatTargets(d.rm_cat);
        try { localStorage.setItem('rm_cat', JSON.stringify(d.rm_cat)); } catch {}
      }
      if (d.rm_staff && typeof d.rm_staff === 'object') {
        setStaffTargets(d.rm_staff);
        try { localStorage.setItem('rm_staff', JSON.stringify(d.rm_staff)); } catch {}
      }
      if (d.rm_sal_base && typeof d.rm_sal_base === 'object') {
        setSalaryBase(d.rm_sal_base);
        try { localStorage.setItem('rm_sal_base', JSON.stringify(d.rm_sal_base)); } catch {}
      }
      if (d.rm_sal_cfg && typeof d.rm_sal_cfg === 'object') {
        const sc=d.rm_sal_cfg as any; if(sc.weekOffs==null) sc.weekOffs=4; if(!sc.pin) sc.pin='1234';
        setSalaryConfig(sc as typeof salaryConfig);
        try { localStorage.setItem('rm_sal_cfg', JSON.stringify(sc)); } catch {}
      }
      if (d.rm_sal_month && typeof d.rm_sal_month === 'object') {
        setSalaryMonthData(d.rm_sal_month);
        try { localStorage.setItem('rm_sal_month', JSON.stringify(d.rm_sal_month)); } catch {}
      }
      if (d.rm_sal_snaps && typeof d.rm_sal_snaps === 'object') {
        setSavedSalarySheets(d.rm_sal_snaps);
        try { localStorage.setItem('rm_sal_snaps', JSON.stringify(d.rm_sal_snaps)); } catch {}
      }
      if (d.rm_dsr && typeof d.rm_dsr === 'object') {
        setDsrManual(d.rm_dsr);
        try { localStorage.setItem('rm_dsr', JSON.stringify(d.rm_dsr)); } catch {}
      }
      if (d.rm_dsr_mt && typeof d.rm_dsr_mt === 'object') {
        setDsrMonthlyTarget(d.rm_dsr_mt);
        try { localStorage.setItem('rm_dsr_mt', JSON.stringify(d.rm_dsr_mt)); } catch {}
      }
    }).catch(()=>{});
  }, []);

  const TABS = ['🏆 Rankings', '🔍 Category', '💳 Memberships', '📅 Sales Reports', '⚠️ Less than 2 Qty Bills', '📆 Monthly Breakdown', '📊 DSR', '📋 Cat Wise', '👥 Staff Wise', '😞 Loss of Sale', '🎯 CMP Tracker', '💰 Salary Sheet'];

  const handleFile = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true); setError(null); setRows([]); setSelMonth('All');
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const raw = parseCSV(ev.target?.result as string);
        const processed = processRows(raw);
        if (!processed.length) throw new Error('No valid rows found. Check column names (BillDate, SalesPerson, GSV, Quantity, InvoiceNumber, Category).');
        setRows(processed);
        // also keep this report in the saved sales history (Dashboard + Sales Trends). Repeats never double count.
        setTrendsMsg('Saving to sales history…');
        const form = new FormData(); form.append('file', file);
        api.post('/sales/import', form, { headers: { 'Content-Type': 'multipart/form-data' } })
          .then(r => { const d = r.data.data; setTrendsMsg(`Saved to sales history: ${d.lines} lines, ${d.from} to ${d.to}`); })
          .catch(ex => setTrendsMsg(ex.response?.data?.code === 'FEWER_LINES' ? 'Not saved to sales history: this file has fewer lines than already saved for those dates. Upload it in Sales Trends > Data to replace.' : `Could not save to sales history (${ex.response?.data?.error || ex.message}). This report still works here.`));
      } catch (ex: any) { setError(ex.message); }
      setLoading(false);
    };
    reader.readAsText(file);
    e.target.value = '';
  }, []);

  // All base sales rows (no membership, no free sample)
  const salesRows = useMemo(() => rows.filter(r => !r.isMembership && r.Category !== 'Free Sample Category'), [rows]);

  // Available months sorted chronologically
  const availableMonths = useMemo(() => {
    const keys = Array.from(new Set(salesRows.map(r => r.MonthKey))).sort();
    return keys.map(k => ({ key: k, label: monthLabel(k) }));
  }, [salesRows]);

  // Month-filtered sales rows — used by ALL tabs
  const activeSalesRows = useMemo(() => {
    if (selMonth === 'All') return salesRows;
    return salesRows.filter(r => r.MonthKey === selMonth);
  }, [salesRows, selMonth]);

  // Membership rows (also month-filtered)
  const memRows = useMemo(() => {
    const base = rows.filter(r => r.isMembership);
    if (selMonth === 'All') return base;
    return base.filter(r => r.MonthKey === selMonth);
  }, [rows, selMonth]);

  const staffStats = useMemo(() => buildStaffStats(activeSalesRows), [activeSalesRows]);
  const maxWeek = useMemo(() => Math.max(0, ...activeSalesRows.map(r => r.Week)), [activeSalesRows]);

  const weeklyWinners = useMemo(() => {
    if (!maxWeek) return [];
    return buildStaffStats(activeSalesRows.filter(r => r.Week === maxWeek)).filter(s => s.aupt >= 4 && s.avpt >= 3000);
  }, [activeSalesRows, maxWeek]);

  const categories = useMemo(() => ['All', ...Array.from(new Set(activeSalesRows.map(r => r.Category).filter(Boolean))).sort()], [activeSalesRows]);
  const subCategories = useMemo(() => {
    if (selCat === 'All') return ['All'];
    return ['All', ...Array.from(new Set(activeSalesRows.filter(r => r.Category === selCat).map(r => r.SubCategory).filter(Boolean))).sort()];
  }, [activeSalesRows, selCat]);

  const filteredCatRows = useMemo(() => {
    let f = activeSalesRows;
    if (selCat !== 'All') f = f.filter(r => r.Category === selCat);
    if (selSub !== 'All') f = f.filter(r => r.SubCategory === selSub);
    return f;
  }, [activeSalesRows, selCat, selSub]);

  const catStats = useMemo(() => {
    const total = filteredCatRows.reduce((s, r) => s + r.GSV, 0);
    const map: Record<string, { sales: number; qty: number; bills: Set<string> }> = {};
    for (const r of filteredCatRows) {
      if (!map[r.SalesPerson]) map[r.SalesPerson] = { sales: 0, qty: 0, bills: new Set() };
      map[r.SalesPerson].sales += r.GSV;
      map[r.SalesPerson].qty += r.Quantity;
      map[r.SalesPerson].bills.add(r.InvoiceNumber);
    }
    return { total, rows: Object.entries(map).map(([name, s]) => ({ name, sales: s.sales, qty: s.qty, bills: s.bills.size, contrib: total ? (s.sales / total) * 100 : 0 })).sort((a, b) => b.sales - a.sales) };
  }, [filteredCatRows]);

  const memHub = useMemo(() => {
    const map: Record<string, Record<string, number>> = {};
    const tiers = new Set<string>();
    for (const r of memRows) {
      const d = fmtDate(r.BillDate);
      const t = `₹${r.GSV}`;
      tiers.add(t);
      if (!map[d]) map[d] = {};
      map[d][t] = (map[d][t] || 0) + 1;
    }
    return { dates: Object.keys(map).sort((a, b) => b.localeCompare(a)), tierList: Array.from(tiers).sort(), map };
  }, [memRows]);

  const dayWise = useMemo(() => {
    const map: Record<string, { date: Date; day: string; gsv: number }> = {};
    for (const r of activeSalesRows) {
      const k = r.BillDate.toISOString().slice(0, 10);
      if (!map[k]) map[k] = { date: r.BillDate, day: r.DayName, gsv: 0 };
      map[k].gsv += r.GSV;
    }
    return Object.values(map).sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [activeSalesRows]);

  const weekWise = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of activeSalesRows) { map[r.WeekLabel] = (map[r.WeekLabel] || 0) + r.GSV; }
    return Object.entries(map).sort((a, b) => a[0].localeCompare(b[0]));
  }, [activeSalesRows]);

  // Monthly Breakdown: staff × month matrix
  const monthlyBreakdown = useMemo(() => {
    const months = availableMonths.map(m => m.key);
    const staffSet = new Set(salesRows.map(r => r.SalesPerson));
    const staffList = Array.from(staffSet).sort();
    type CellData = { gsv: number; qty: number; bills: Set<string>; invQty: Map<string, number> };
    const grid: Record<string, Record<string, CellData>> = {};
    for (const r of salesRows) {
      if (!grid[r.SalesPerson]) grid[r.SalesPerson] = {};
      if (!grid[r.SalesPerson][r.MonthKey]) grid[r.SalesPerson][r.MonthKey] = { gsv: 0, qty: 0, bills: new Set(), invQty: new Map() };
      const cell = grid[r.SalesPerson][r.MonthKey];
      cell.gsv += r.GSV;
      cell.qty += r.Quantity;
      cell.bills.add(r.InvoiceNumber);
      cell.invQty.set(r.InvoiceNumber, (cell.invQty.get(r.InvoiceNumber) || 0) + r.Quantity);
    }
    // Monthly totals
    const monthTotals: Record<string, { gsv: number; bills: Set<string> }> = {};
    for (const mk of months) {
      monthTotals[mk] = { gsv: 0, bills: new Set() };
      for (const r of salesRows.filter(x => x.MonthKey === mk)) {
        monthTotals[mk].gsv += r.GSV;
        monthTotals[mk].bills.add(r.InvoiceNumber);
      }
    }
    return { months, staffList, grid, monthTotals };
  }, [salesRows, availableMonths]);

  const selectStyle = { padding: '5px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontSize: 13 };
  const card = { background: 'var(--bg1)', border: '1px solid var(--border)', borderRadius: 10, padding: 16, marginBottom: 16 };
  const th = { padding: '8px 12px', fontSize: 12, fontWeight: 700, color: 'var(--text2)', textAlign: 'left' as const, borderBottom: '2px solid var(--border)', whiteSpace: 'nowrap' as const };
  const td = { padding: '7px 12px', fontSize: 13, borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' as const };
  const tdR = { ...td, textAlign: 'right' as const, fontVariantNumeric: 'tabular-nums' };
  const badge = (color: string) => ({ display: 'inline-block', padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: `${color}22`, color });

  const activeLabel = selMonth === 'All' ? 'All Months' : monthLabel(selMonth);
  const activeTotalGSV = activeSalesRows.reduce((s, r) => s + r.GSV, 0);
  const activeTotalBills = new Set(activeSalesRows.map(r => r.InvoiceNumber)).size;

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      <div className="page-header" style={{ marginBottom: 16 }}>
        <div>
          <div className="page-title">📊 Retail Matrix</div>
          <div className="page-sub">Staff rankings, category analysis &amp; KPIs — upload article sale report to begin</div>
        </div>
        <label style={{ cursor: 'pointer' }}>
          <input type="file" accept=".csv" onChange={handleFile} style={{ display: 'none' }} />
          <span className="btn btn-brand btn-sm">{loading ? '⟳ Loading…' : rows.length ? '🔄 Re-upload CSV' : '📂 Upload CSV'}</span>
        </label>
      </div>

      {error && (
        <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,0.08)', color: 'var(--red)', border: '1px solid rgba(239,68,68,0.25)', fontSize: 13 }}>
          ✗ {error}
        </div>
      )}

      {trendsMsg && <div style={{ marginBottom: 10, fontSize: 12, color: 'var(--text2)' }}>📈 {trendsMsg}</div>}

      {!rows.length && !loading && activeTab < 6 && (
        <div style={{ ...card, padding: 48, textAlign: 'center', color: 'var(--text2)' }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📈</div>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>Upload Article Sale Report CSV</div>
          <div style={{ fontSize: 13 }}>Required columns: BillDate, SalesPerson, GSV, Quantity, InvoiceNumber, Category, SubCategory, ProductName</div>
        </div>
      )}

      {/* Tab bar — always visible */}
      <div style={{ display:'flex', gap:4, marginBottom:16, flexWrap:'wrap' }}>
        {TABS.map((t,i)=>(
          <button key={i} onClick={()=>setActiveTab(i)} className={`btn btn-sm ${activeTab===i?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>{t}</button>
        ))}
      </div>

      {rows.length > 0 && activeTab < 6 && (
        <>
          {/* Summary stats */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12, marginBottom: 12 }}>
            {[
              { label: `Total GSV${selMonth !== 'All' ? ` · ${activeLabel}` : ''}`, value: fmtRs(activeTotalGSV), color: '#1d4ed8' },
              { label: `Total Bills${selMonth !== 'All' ? ` · ${activeLabel}` : ''}`, value: activeTotalBills, color: '#059669' },
              { label: 'Staff Count', value: staffStats.length, color: '#7c3aed' },
              { label: 'File', value: fileName, color: '#b45309' },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ ...card, marginBottom: 0, padding: '12px 16px' }}>
                <div style={{ fontSize: 11, color: 'var(--text2)', fontWeight: 600, marginBottom: 4 }}>{label}</div>
                <div style={{ fontSize: 15, fontWeight: 700, color }}>{value}</div>
              </div>
            ))}
          </div>

          {/* Month filter pills */}
          {availableMonths.length > 1 && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text2)', marginRight: 2 }}>📅 MONTH:</span>
              {[{ key: 'All', label: 'All Months' }, ...availableMonths].map(m => (
                <button
                  key={m.key}
                  onClick={() => setSelMonth(m.key)}
                  className={`btn btn-sm ${selMonth === m.key ? 'btn-brand' : 'btn-ghost'}`}
                  style={{ fontSize: 12, padding: '4px 12px' }}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}

          {/* ── Tab 0: Rankings ── */}
          {activeTab === 0 && (
            <div style={card}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12, gap:8, flexWrap:'wrap' }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>🏆 Staff Rankings — {activeLabel}</div>
                <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                  const rows=staffStats.map(s=>({'Rank':s.rank,'Name':s.name,'Total GSV (₹)':Math.round(s.gsv),'Qty':s.qty,'Bills':s.bills,'AVPT (₹)':Math.round(s.avpt),'AUPT':+s.aupt.toFixed(2),'≤2 Qty Bills':s.singleBills,'≤2 Qty %':+s.singlePct.toFixed(1)}));
                  const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Rankings');
                  XLSX.writeFile(wb,`Rankings_${activeLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                }}>⬇ Download Excel</button>
              </div>
              <div className="tbl-wrap">
                <table>
                  <thead>
                    <tr>{['Rank', 'Name', 'Total GSV', 'Qty', 'Bills', 'AVPT', 'AUPT', '≤2 Qty Bills', '≤2 Qty %'].map(h => <th key={h} style={th}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {staffStats.map(s => (
                      <tr key={s.name}>
                        <td style={td}><span style={badge(s.rank === 1 ? '#f59e0b' : s.rank === 2 ? '#6b7280' : s.rank === 3 ? '#b45309' : '#1d4ed8')}>#{s.rank}</span></td>
                        <td style={{ ...td, fontWeight: 600 }}>{s.name}</td>
                        <td style={tdR}>{fmtRs(s.gsv)}</td>
                        <td style={tdR}>{s.qty}</td>
                        <td style={tdR}>{s.bills}</td>
                        <td style={tdR}>{fmtRs(s.avpt)}</td>
                        <td style={{ ...tdR, color: s.aupt >= 4 ? 'var(--green)' : 'var(--text1)' }}>{s.aupt.toFixed(2)}</td>
                        <td style={tdR}>{s.singleBills}</td>
                        <td style={{ ...tdR, color: s.singlePct > 30 ? 'var(--red)' : 'var(--text1)' }}>{s.singlePct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: 20, padding: '14px 16px', borderRadius: 8, background: 'var(--bg2)' }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>🎯 Weekly Incentive Qualifiers — Week {maxWeek} (AUPT ≥ 4 &amp; AVPT ≥ ₹3,000)</div>
                {weeklyWinners.length ? (
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {weeklyWinners.map(w => (
                      <div key={w.name} style={{ padding: '8px 14px', borderRadius: 8, background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.3)', fontSize: 13 }}>
                        <span style={{ fontWeight: 700, color: 'var(--green)' }}>🎉 {w.name}</span>
                        <span style={{ color: 'var(--text2)', marginLeft: 10 }}>AVPT {fmtRs(w.avpt)} · AUPT {w.aupt.toFixed(2)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--text2)' }}>No qualifiers yet for Week {maxWeek} (AUPT ≥ 4 and AVPT ≥ ₹3,000 required)</div>
                )}
              </div>
            </div>
          )}

          {/* ── Tab 1: Category ── */}
          {activeTab === 1 && (
            <div style={card}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
                <div>
                  <label style={{ fontSize: 11, color: 'var(--text2)', fontWeight: 600, display: 'block', marginBottom: 3 }}>Category</label>
                  <select value={selCat} onChange={e => { setSelCat(e.target.value); setSelSub('All'); }} style={selectStyle}>
                    {categories.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label style={{ fontSize: 11, color: 'var(--text2)', fontWeight: 600, display: 'block', marginBottom: 3 }}>Sub-Category</label>
                  <select value={selSub} onChange={e => setSelSub(e.target.value)} style={selectStyle}>
                    {subCategories.map(c => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', marginTop: 16, fontSize: 13, color: 'var(--text2)' }}>
                  <input type="checkbox" checked={transpose} onChange={e => setTranspose(e.target.checked)} />
                  🔄 Transpose View
                </label>
                <div style={{ marginLeft: 'auto', display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#1d4ed8' }}>{activeLabel} · Total: {fmtRs(catStats.total)}</div>
                  <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                    const rows=catStats.rows.map(r=>({'SalesPerson':r.name,'Sales (₹)':Math.round(r.sales),'Contrib %':+r.contrib.toFixed(1),'Qty':r.qty,'Bills':r.bills}));
                    rows.push({'SalesPerson':'TOTAL','Sales (₹)':Math.round(catStats.total),'Contrib %':100,'Qty':catStats.rows.reduce((s,r)=>s+r.qty,0),'Bills':catStats.rows.reduce((s,r)=>s+r.bills,0)});
                    const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Category');
                    XLSX.writeFile(wb,`Category_${selCat}_${activeLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                  }}>⬇ Download Excel</button>
                </div>
              </div>
              <div className="tbl-wrap">
                {!transpose ? (
                  <table>
                    <thead><tr>{['SalesPerson', 'Sales', 'Contrib %', 'Qty', 'Bills'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {catStats.rows.map(r => (
                        <tr key={r.name}>
                          <td style={{ ...td, fontWeight: 600 }}>{r.name}</td>
                          <td style={tdR}>{fmtRs(r.sales)}</td>
                          <td style={tdR}>{r.contrib.toFixed(1)}%</td>
                          <td style={tdR}>{r.qty}</td>
                          <td style={tdR}>{r.bills}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table>
                    <thead><tr><th style={th}>KPI</th>{catStats.rows.map(r => <th key={r.name} style={th}>{r.name}</th>)}</tr></thead>
                    <tbody>
                      {(['Sales', 'Contrib %', 'Qty', 'Bills'] as const).map(kpi => (
                        <tr key={kpi}>
                          <td style={{ ...td, fontWeight: 600 }}>{kpi}</td>
                          {catStats.rows.map(r => (
                            <td key={r.name} style={tdR}>
                              {kpi === 'Sales' ? fmtRs(r.sales) : kpi === 'Contrib %' ? `${r.contrib.toFixed(1)}%` : kpi === 'Qty' ? r.qty : r.bills}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* ── Tab 2: Memberships ── */}
          {activeTab === 2 && (
            <div style={card}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12, gap:8 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>💳 Membership Hub — {activeLabel}</div>
                {memRows.length>0&&<button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                  const rows=memHub.dates.map(d=>{const row:Record<string,string|number>={'Date':d};memHub.tierList.forEach(t=>{row[t]=memHub.map[d]?.[t]||0;});return row;});
                  const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Memberships');
                  XLSX.writeFile(wb,`Memberships_${activeLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                }}>⬇ Download Excel</button>}
              </div>
              {memRows.length === 0 ? (
                <div style={{ padding: 24, textAlign: 'center', color: 'var(--text2)', fontSize: 13 }}>No memberships found in data.</div>
              ) : (
                <div className="tbl-wrap">
                  <table>
                    <thead><tr><th style={th}>Date</th>{memHub.tierList.map(t => <th key={t} style={th}>{t}</th>)}</tr></thead>
                    <tbody>
                      {memHub.dates.map(d => (
                        <tr key={d}>
                          <td style={{ ...td, fontWeight: 600 }}>{d}</td>
                          {memHub.tierList.map(t => <td key={t} style={{ ...tdR, color: memHub.map[d]?.[t] ? 'var(--text1)' : 'var(--text2)' }}>{memHub.map[d]?.[t] || '—'}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ── Tab 3: Sales Reports ── */}
          {activeTab === 3 && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div style={card}>
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:10 }}>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>📅 Day-wise Sales — {activeLabel}</div>
                  <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                    const rows=dayWise.map(d=>({'Date':fmtDate(d.date),'Day':d.day,'GSV (₹)':Math.round(d.gsv)}));
                    const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'DayWise');
                    XLSX.writeFile(wb,`DayWise_${activeLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                  }}>⬇</button>
                </div>
                <div className="tbl-wrap">
                  <table>
                    <thead><tr><th style={th}>Date</th><th style={th}>Day</th><th style={th}>GSV</th></tr></thead>
                    <tbody>
                      {dayWise.map(d => (
                        <tr key={d.date.toISOString()}>
                          <td style={{ ...td, fontWeight: 600 }}>{fmtDate(d.date)}</td>
                          <td style={{ ...td, color: 'var(--text2)' }}>{d.day}</td>
                          <td style={tdR}>{fmtRs(d.gsv)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div style={card}>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>🗓️ Week-wise Sales — {activeLabel}</div>
                <div className="tbl-wrap">
                  <table>
                    <thead><tr><th style={th}>Week</th><th style={th}>GSV</th></tr></thead>
                    <tbody>{weekWise.map(([week, gsv]) => <tr key={week}><td style={{ ...td, fontWeight: 600 }}>{week}</td><td style={tdR}>{fmtRs(gsv)}</td></tr>)}</tbody>
                    <tfoot><tr style={{ background: 'var(--bg2)', fontWeight: 700 }}><td style={td}>Total</td><td style={tdR}>{fmtRs(weekWise.reduce((s, [, g]) => s + g, 0))}</td></tr></tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ── Tab 4: Less than 2 Qty Bills ── */}
          {activeTab === 4 && (
            <div style={card}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:4, gap:8 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>⚠️ Less than 2 Qty Bills — {activeLabel}</div>
                <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                  const sorted=[...staffStats].sort((a,b)=>b.singlePct-a.singlePct);
                  const rows=sorted.map(s=>({'Rank':s.rank,'SalesPerson':s.name,'Total Bills':s.bills,'≤2 Qty Bills':s.singleBills,'≤2 Qty %':+s.singlePct.toFixed(1)}));
                  const ws=XLSX.utils.json_to_sheet(rows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'LT2QtyBills');
                  XLSX.writeFile(wb,`LT2Bills_${activeLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                }}>⬇ Download Excel</button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 12 }}>Staff with high ≤2 quantity bills need upselling improvement</div>
              <div className="tbl-wrap">
                <table>
                  <thead><tr>{['Rank', 'SalesPerson', 'Total Bills', '≤2 Qty Bills', '≤2 Qty %'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {[...staffStats].sort((a, b) => b.singlePct - a.singlePct).map(s => (
                      <tr key={s.name}>
                        <td style={td}>#{s.rank}</td>
                        <td style={{ ...td, fontWeight: 600 }}>{s.name}</td>
                        <td style={tdR}>{s.bills}</td>
                        <td style={tdR}>{s.singleBills}</td>
                        <td style={{ ...tdR, fontWeight: 700, color: s.singlePct > 40 ? 'var(--red)' : s.singlePct > 25 ? '#d97706' : 'var(--green)' }}>{s.singlePct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    {(() => {
                      const totalBills = staffStats.reduce((s, x) => s + x.bills, 0);
                      const totalSingle = staffStats.reduce((s, x) => s + x.singleBills, 0);
                      const totalPct = totalBills ? (totalSingle / totalBills) * 100 : 0;
                      const avgPct = staffStats.length ? staffStats.reduce((s, x) => s + x.singlePct, 0) / staffStats.length : 0;
                      return (
                        <>
                          <tr style={{ background: 'var(--bg2)', fontWeight: 700 }}>
                            <td style={td} colSpan={2}>Total</td>
                            <td style={tdR}>{totalBills}</td>
                            <td style={tdR}>{totalSingle}</td>
                            <td style={{ ...tdR, color: totalPct > 40 ? 'var(--red)' : totalPct > 25 ? '#d97706' : 'var(--green)' }}>{totalPct.toFixed(1)}%</td>
                          </tr>
                          <tr style={{ background: 'var(--bg2)', fontWeight: 700, borderTop: '1px dashed var(--border)' }}>
                            <td style={td} colSpan={2}>Store Avg / Staff</td>
                            <td style={{ ...tdR, color: 'var(--text2)' }}>{staffStats.length ? Math.round(totalBills / staffStats.length) : '—'}</td>
                            <td style={{ ...tdR, color: 'var(--text2)' }}>{staffStats.length ? Math.round(totalSingle / staffStats.length) : '—'}</td>
                            <td style={{ ...tdR, color: avgPct > 40 ? 'var(--red)' : avgPct > 25 ? '#d97706' : 'var(--green)' }}>{avgPct.toFixed(1)}%</td>
                          </tr>
                        </>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* ── Tab 5: Monthly Breakdown ── */}
          {activeTab === 5 && (() => {
            const visibleMonths = selMonth === 'All' ? monthlyBreakdown.months : monthlyBreakdown.months.filter(mk => mk === selMonth);
            const breakdownLabel = selMonth === 'All' ? 'All Months' : monthLabel(selMonth);
            return (
            <div style={card}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:4, gap:8 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>📆 Monthly Breakdown — All Staff × {breakdownLabel}</div>
                <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                  const dataRows:Record<string,string|number>[]=[];
                  monthlyBreakdown.staffList.forEach(name=>{
                    const row:Record<string,string|number>={'Staff':name};
                    visibleMonths.forEach(mk=>{
                      const cell=monthlyBreakdown.grid[name]?.[mk];
                      row[`${monthLabel(mk)} GSV`]=cell?Math.round(cell.gsv):0;
                      row[`${monthLabel(mk)} Bills`]=cell?cell.bills.size:0;
                      row[`${monthLabel(mk)} AVPT`]=cell&&cell.bills.size?Math.round(cell.gsv/cell.bills.size):0;
                    });
                    dataRows.push(row);
                  });
                  const ws=XLSX.utils.json_to_sheet(dataRows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'MonthlyBreakdown');
                  XLSX.writeFile(wb,`MonthlyBreakdown_${breakdownLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                }}>⬇ Download Excel</button>
              </div>
              <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 14 }}>Click a month card to drill into that month · click again to reset</div>

              {/* Month totals row */}
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${monthlyBreakdown.months.length}, 1fr)`, gap: 8, marginBottom: 16 }}>
                {monthlyBreakdown.months.map(mk => {
                  const mt = monthlyBreakdown.monthTotals[mk];
                  return (
                    <div
                      key={mk}
                      onClick={() => setSelMonth(mk === selMonth ? 'All' : mk)}
                      style={{ padding: '10px 12px', borderRadius: 8, background: selMonth === mk ? 'rgba(29,78,216,0.1)' : 'var(--bg2)', border: selMonth === mk ? '2px solid #1d4ed8' : '1px solid var(--border)', cursor: 'pointer', textAlign: 'center' }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: selMonth === mk ? '#1d4ed8' : 'var(--text2)', marginBottom: 3 }}>{monthLabel(mk)}</div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text1)' }}>{fmtRs(mt.gsv)}</div>
                      <div style={{ fontSize: 11, color: 'var(--text2)' }}>{mt.bills.size} bills</div>
                    </div>
                  );
                })}
              </div>

              {/* Unified Staff × Month matrix */}
              <div className="tbl-wrap">
                <table>
                  <thead>
                    <tr>
                      <th style={{ ...th, minWidth: 110 }}>Staff</th>
                      <th style={{ ...th, minWidth: 80, color: 'var(--text2)' }}>Metric</th>
                      {visibleMonths.map(mk => <th key={mk} style={{ ...th, textAlign: 'right' as const, minWidth: 90 }}>{monthLabel(mk)}</th>)}
                      <th style={{ ...th, textAlign: 'right' as const, minWidth: 90, color: '#1d4ed8' }}>Overall</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlyBreakdown.staffList.map((name, si) => {
                      const totalGsv   = visibleMonths.reduce((s, mk) => s + (monthlyBreakdown.grid[name]?.[mk]?.gsv || 0), 0);
                      const totalBills = visibleMonths.reduce((s, mk) => s + (monthlyBreakdown.grid[name]?.[mk]?.bills.size || 0), 0);
                      const totalQty   = visibleMonths.reduce((s, mk) => s + (monthlyBreakdown.grid[name]?.[mk]?.qty || 0), 0);
                      const overallAvpt = totalBills ? Math.round(totalGsv / totalBills) : 0;
                      const overallAupt = totalBills ? Math.round((totalQty / totalBills) * 100) / 100 : 0;
                      const totalSingle = visibleMonths.reduce((s, mk) => {
                        const cell = monthlyBreakdown.grid[name]?.[mk];
                        if (!cell) return s;
                        return s + [...cell.invQty.values()].filter(q => q <= 2).length;
                      }, 0);
                      const overallSinglePct = totalBills ? (totalSingle / totalBills) * 100 : 0;
                      const rowBg = si % 2 === 0 ? 'var(--bg1)' : 'var(--bg2)';
                      const subTd = { ...td, background: rowBg, fontSize: 12 };
                      const subTdR = { ...tdR, background: rowBg, fontSize: 12 };
                      const label = (txt: string, color?: string) => (
                        <td style={{ ...subTd, color: color || 'var(--text2)', fontWeight: 600, paddingLeft: 10 }}>{txt}</td>
                      );
                      return (
                        <React.Fragment key={name}>
                          {/* GSV row */}
                          <tr>
                            <td style={{ ...subTd, fontWeight: 700, verticalAlign: 'top', borderTop: '2px solid var(--border)' }} rowSpan={5}>{name}</td>
                            {label('GSV', '#1d4ed8')}
                            {visibleMonths.map(mk => {
                              const gsv = monthlyBreakdown.grid[name]?.[mk]?.gsv || 0;
                              return <td key={mk} style={{ ...subTdR, borderTop: '2px solid var(--border)' }}>{gsv ? fmtRs(gsv) : <span style={{ color: 'var(--text2)' }}>—</span>}</td>;
                            })}
                            <td style={{ ...subTdR, fontWeight: 700, color: '#1d4ed8', borderTop: '2px solid var(--border)' }}>{fmtRs(totalGsv)}</td>
                          </tr>
                          {/* Bills row */}
                          <tr>
                            {label('Bills', '#059669')}
                            {visibleMonths.map(mk => {
                              const b = monthlyBreakdown.grid[name]?.[mk]?.bills.size || 0;
                              return <td key={mk} style={subTdR}>{b || <span style={{ color: 'var(--text2)' }}>—</span>}</td>;
                            })}
                            <td style={{ ...subTdR, fontWeight: 700, color: '#059669' }}>{totalBills}</td>
                          </tr>
                          {/* AVPT row */}
                          <tr>
                            {label('AVPT')}
                            {visibleMonths.map(mk => {
                              const cell = monthlyBreakdown.grid[name]?.[mk];
                              if (!cell || cell.bills.size === 0) return <td key={mk} style={{ ...subTdR, color: 'var(--text2)' }}>—</td>;
                              const avpt = Math.round(cell.gsv / cell.bills.size);
                              return <td key={mk} style={{ ...subTdR, color: avpt >= 3000 ? 'var(--green)' : avpt >= 2000 ? '#d97706' : 'var(--red)' }}>{fmtRs(avpt)}</td>;
                            })}
                            <td style={{ ...subTdR, fontWeight: 700, color: overallAvpt >= 3000 ? 'var(--green)' : overallAvpt >= 2000 ? '#d97706' : 'var(--red)' }}>{overallAvpt ? fmtRs(overallAvpt) : '—'}</td>
                          </tr>
                          {/* AUPT row */}
                          <tr>
                            {label('AUPT')}
                            {visibleMonths.map(mk => {
                              const cell = monthlyBreakdown.grid[name]?.[mk];
                              if (!cell || cell.bills.size === 0) return <td key={mk} style={{ ...subTdR, color: 'var(--text2)' }}>—</td>;
                              const aupt = Math.round((cell.qty / cell.bills.size) * 100) / 100;
                              return <td key={mk} style={{ ...subTdR, color: aupt >= 4 ? 'var(--green)' : aupt >= 3 ? '#d97706' : 'var(--red)' }}>{aupt.toFixed(2)}</td>;
                            })}
                            <td style={{ ...subTdR, fontWeight: 700, color: overallAupt >= 4 ? 'var(--green)' : overallAupt >= 3 ? '#d97706' : 'var(--red)' }}>{overallAupt ? overallAupt.toFixed(2) : '—'}</td>
                          </tr>
                          {/* ≤2 Qty% row */}
                          <tr>
                            {label('≤2 Qty%')}
                            {visibleMonths.map(mk => {
                              const cell = monthlyBreakdown.grid[name]?.[mk];
                              if (!cell || cell.bills.size === 0) return <td key={mk} style={{ ...subTdR, color: 'var(--text2)' }}>—</td>;
                              const single = [...cell.invQty.values()].filter(q => q <= 2).length;
                              const pct = (single / cell.bills.size) * 100;
                              return <td key={mk} style={{ ...subTdR, color: pct > 40 ? 'var(--red)' : pct > 25 ? '#d97706' : 'var(--green)' }}>{pct.toFixed(0)}%</td>;
                            })}
                            <td style={{ ...subTdR, fontWeight: 700, color: overallSinglePct > 40 ? 'var(--red)' : overallSinglePct > 25 ? '#d97706' : 'var(--green)' }}>{overallSinglePct.toFixed(1)}%</td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {/* Store totals */}
                    {(() => {
                      const storeGsv   = visibleMonths.reduce((s, mk) => s + monthlyBreakdown.monthTotals[mk].gsv, 0);
                      const storeBills = visibleMonths.reduce((s, mk) => s + monthlyBreakdown.monthTotals[mk].bills.size, 0);
                      const storeQty   = salesRows.filter(r => visibleMonths.includes(r.MonthKey)).reduce((s,r) => s + r.Quantity, 0);
                      const storeAvpt  = storeBills ? Math.round(storeGsv / storeBills) : 0;
                      const storeAupt  = storeBills ? Math.round((storeQty / storeBills) * 100) / 100 : 0;
                      const storeSingle = visibleMonths.reduce((s, mk) => {
                        return s + monthlyBreakdown.staffList.reduce((ss, name) => {
                          const cell = monthlyBreakdown.grid[name]?.[mk];
                          if (!cell) return ss;
                          return ss + [...cell.invQty.values()].filter(q => q <= 2).length;
                        }, 0);
                      }, 0);
                      const storeSinglePct = storeBills ? (storeSingle / storeBills) * 100 : 0;
                      const fw: React.CSSProperties = { background: 'var(--bg2)', fontWeight: 700 };
                      const footTd = { ...td, ...fw };
                      const footTdR = { ...tdR, ...fw };
                      return (
                        <>
                          <tr style={fw}>
                            <td style={{ ...footTd, borderTop: '2px solid var(--border)' }} rowSpan={5}>Store Total</td>
                            <td style={{ ...footTd, color: '#1d4ed8', paddingLeft: 10, borderTop: '2px solid var(--border)' }}>GSV</td>
                            {visibleMonths.map(mk => <td key={mk} style={{ ...footTdR, borderTop: '2px solid var(--border)' }}>{fmtRs(monthlyBreakdown.monthTotals[mk].gsv)}</td>)}
                            <td style={{ ...footTdR, color: '#1d4ed8', borderTop: '2px solid var(--border)' }}>{fmtRs(storeGsv)}</td>
                          </tr>
                          <tr style={fw}>
                            <td style={{ ...footTd, color: '#059669', paddingLeft: 10 }}>Bills</td>
                            {visibleMonths.map(mk => <td key={mk} style={{ ...footTdR, color: '#059669' }}>{monthlyBreakdown.monthTotals[mk].bills.size}</td>)}
                            <td style={{ ...footTdR, color: '#059669' }}>{storeBills}</td>
                          </tr>
                          <tr style={fw}>
                            <td style={{ ...footTd, paddingLeft: 10 }}>AVPT</td>
                            {visibleMonths.map(mk => {
                              const mt = monthlyBreakdown.monthTotals[mk];
                              const avpt = mt.bills.size ? Math.round(mt.gsv / mt.bills.size) : 0;
                              return <td key={mk} style={{ ...footTdR, color: avpt >= 3000 ? 'var(--green)' : avpt >= 2000 ? '#d97706' : 'var(--red)' }}>{fmtRs(avpt)}</td>;
                            })}
                            <td style={{ ...footTdR, color: storeAvpt >= 3000 ? 'var(--green)' : storeAvpt >= 2000 ? '#d97706' : 'var(--red)' }}>{storeAvpt ? fmtRs(storeAvpt) : '—'}</td>
                          </tr>
                          <tr style={fw}>
                            <td style={{ ...footTd, paddingLeft: 10 }}>AUPT</td>
                            {visibleMonths.map(mk => {
                              const mt = monthlyBreakdown.monthTotals[mk];
                              const q = salesRows.filter(r => r.MonthKey === mk).reduce((s,r)=>s+r.Quantity,0);
                              const aupt = mt.bills.size ? Math.round((q / mt.bills.size) * 100) / 100 : 0;
                              return <td key={mk} style={{ ...footTdR, color: aupt >= 4 ? 'var(--green)' : aupt >= 3 ? '#d97706' : 'var(--red)' }}>{aupt.toFixed(2)}</td>;
                            })}
                            <td style={{ ...footTdR, color: storeAupt >= 4 ? 'var(--green)' : storeAupt >= 3 ? '#d97706' : 'var(--red)' }}>{storeAupt ? storeAupt.toFixed(2) : '—'}</td>
                          </tr>
                          <tr style={fw}>
                            <td style={{ ...footTd, paddingLeft: 10 }}>≤2 Qty%</td>
                            {visibleMonths.map(mk => {
                              const mt = monthlyBreakdown.monthTotals[mk];
                              const single = monthlyBreakdown.staffList.reduce((ss, name) => {
                                const cell = monthlyBreakdown.grid[name]?.[mk];
                                if (!cell) return ss;
                                return ss + [...cell.invQty.values()].filter(q => q <= 2).length;
                              }, 0);
                              const pct = mt.bills.size ? (single / mt.bills.size) * 100 : 0;
                              return <td key={mk} style={{ ...footTdR, color: pct > 40 ? 'var(--red)' : pct > 25 ? '#d97706' : 'var(--green)' }}>{pct.toFixed(0)}%</td>;
                            })}
                            <td style={{ ...footTdR, color: storeSinglePct > 40 ? 'var(--red)' : storeSinglePct > 25 ? '#d97706' : 'var(--green)' }}>{storeSinglePct.toFixed(1)}%</td>
                          </tr>
                        </>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
            </div>
            );
          })()}

        </>
      )}

      {/* ── Tab 6: DSR ── */}
      {activeTab === 6 && (() => {
        const monthKey = selMonth === 'All' ? (() => { const n=new Date(); return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}`; })() : selMonth;
        const [mY, mMo] = monthKey.split('-').map(Number);
        const totalDaysInMonth = new Date(mY, mMo, 0).getDate();
        const monthlyTarget = dsrMonthlyTarget[monthKey] || 0;

        const dsrDays: {dateKey:string;date:Date;day:string;sale:number;bills:number;qty:number}[] = [];
        if (rows.length > 0) {
          const DNAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
          const tRows = selMonth==='All' ? salesRows : salesRows.filter(r=>r.MonthKey===selMonth);
          const dm = new Map<string,{date:Date;sale:number;bills:Set<string>;qty:number}>();
          for (const r of tRows) {
            const k=r.BillDate.toISOString().slice(0,10);
            if(!dm.has(k)) dm.set(k,{date:r.BillDate,sale:0,bills:new Set(),qty:0});
            const d=dm.get(k)!; d.sale+=r.GSV; d.bills.add(r.InvoiceNumber); d.qty+=r.Quantity;
          }
          // Fill all days of the month, not just days with sales
          for (let d=1; d<=totalDaysInMonth; d++) {
            const date = new Date(mY, mMo-1, d);
            const k = date.toISOString().slice(0,10);
            const v = dm.get(k);
            dsrDays.push({dateKey:k,date,day:DNAMES[date.getDay()],sale:v?.sale||0,bills:v?.bills.size||0,qty:v?.qty||0});
          }
        }

        // Rolling target logic: each day's target = (remaining target) / (remaining days)
        const today = new Date(); today.setHours(0,0,0,0);
        let cumulativeSale = 0;
        const dayTargets: Record<string, number> = {};
        if (monthlyTarget > 0 && dsrDays.length > 0) {
          for (let i = 0; i < dsrDays.length; i++) {
            const remaining = monthlyTarget - cumulativeSale;
            const remainingDays = totalDaysInMonth - i;
            dayTargets[dsrDays[i].dateKey] = Math.round(remaining / remainingDays);
            cumulativeSale += dsrDays[i].sale;
          }
        }

        const mtdSale = dsrDays.reduce((s,d)=>s+d.sale,0);
        const mtdBills = dsrDays.reduce((s,d)=>s+d.bills,0);
        const mtdQty = dsrDays.reduce((s,d)=>s+d.qty,0);
        const mtdTarget = Object.values(dayTargets).reduce((s,v)=>s+v,0);
        const inp: React.CSSProperties={width:80,padding:'3px 6px',fontSize:12,borderRadius:4,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)'};

        return (
          <div style={card}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:12,flexWrap:'wrap',gap:8}}>
              <div style={{fontWeight:700,fontSize:15}}>📊 Daily Sales Report — {!rows.length?'Upload ASR CSV first':selMonth==='All'?'Select a month above':activeLabel}</div>
              <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap'}}>
                {monthlyTarget > 0 ? (
                  <div style={{display:'flex',alignItems:'center',gap:6,background:'rgba(29,78,216,0.08)',borderRadius:8,padding:'6px 12px',fontSize:13}}>
                    <span style={{color:'var(--text2)'}}>Monthly Target:</span>
                    <strong style={{color:'var(--brand)'}}>{monthlyTarget.toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0})}</strong>
                    <button onClick={()=>{setDsrMtInput(String(monthlyTarget));}} className="btn btn-ghost btn-sm" style={{fontSize:11,padding:'2px 6px'}}>✎</button>
                    <span style={{color:'var(--text2)',fontSize:11}}>|</span>
                    <span style={{fontSize:12,color:mtdSale>=mtdTarget*0.5?'var(--green)':'var(--red)'}}>Achieved: {mtdSale.toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0})} ({monthlyTarget?(mtdSale/monthlyTarget*100).toFixed(0):0}%)</span>
                  </div>
                ) : (
                  <div style={{display:'flex',alignItems:'center',gap:6}}>
                    <span style={{fontSize:12,color:'var(--text2)',fontWeight:600}}>Set Monthly Target:</span>
                    <input type="number" placeholder="e.g. 1500000" value={dsrMtInput}
                      onChange={e=>setDsrMtInput(e.target.value)}
                      style={{width:140,padding:'5px 8px',fontSize:12,borderRadius:6,border:'2px solid var(--brand)',background:'var(--bg2)',color:'var(--text1)'}}
                      onKeyDown={e=>{if(e.key==='Enter'&&dsrMtInput){saveDsrMonthlyTarget({...dsrMonthlyTarget,[monthKey]:+dsrMtInput});setDsrMtInput('');}}}/>
                    <button disabled={!dsrMtInput} onClick={()=>{saveDsrMonthlyTarget({...dsrMonthlyTarget,[monthKey]:+dsrMtInput});setDsrMtInput('');}} className="btn btn-brand btn-sm">Set</button>
                  </div>
                )}
                {dsrMtInput && monthlyTarget > 0 && (
                  <div style={{display:'flex',alignItems:'center',gap:6}}>
                    <input type="number" value={dsrMtInput} onChange={e=>setDsrMtInput(e.target.value)}
                      style={{width:120,padding:'5px 8px',fontSize:12,borderRadius:6,border:'2px solid var(--brand)',background:'var(--bg2)',color:'var(--text1)'}}/>
                    <button onClick={()=>{saveDsrMonthlyTarget({...dsrMonthlyTarget,[monthKey]:+dsrMtInput});setDsrMtInput('');}} className="btn btn-brand btn-sm">Update</button>
                    <button onClick={()=>setDsrMtInput('')} className="btn btn-ghost btn-sm">✕</button>
                  </div>
                )}
              </div>
            </div>
            {!rows.length ? (
              <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>Upload Article Sale Report CSV to auto-fill daily sales.</div>
            ) : selMonth==='All' ? (
              <div style={{padding:16,color:'var(--text2)',fontSize:13}}>Select a month from the month filter to view DSR.</div>
            ) : (
              <>
                {monthlyTarget > 0 && (
                  <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:10,marginBottom:12}}>
                    {[
                      {label:'Monthly Target',value:monthlyTarget.toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}),color:'#1d4ed8'},
                      {label:'MTD Sale',value:mtdSale.toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}),color:mtdSale>=mtdTarget*0.9?'#059669':'#dc2626'},
                      {label:'Backlog',value:(monthlyTarget-mtdSale).toLocaleString('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0}),color:(monthlyTarget-mtdSale)<=0?'#059669':'#dc2626'},
                      {label:'Ach%',value:`${(mtdSale/monthlyTarget*100).toFixed(1)}%`,color:mtdSale/monthlyTarget>=1?'#059669':mtdSale/monthlyTarget>=0.8?'#d97706':'#dc2626'},
                    ].map(({label,value,color})=>(
                      <div key={label} style={{padding:'8px 12px',borderRadius:8,background:'var(--bg1)',border:'1px solid var(--border)'}}>
                        <div style={{fontSize:10,color:'var(--text2)',fontWeight:600,marginBottom:2}}>{label}</div>
                        <div style={{fontSize:15,fontWeight:700,color}}>{value}</div>
                      </div>
                    ))}
                  </div>
                )}
                {dsrDays.length > 0 && (
                  <div style={{display:'flex',justifyContent:'flex-end',marginBottom:8}}>
                    <button className="btn btn-ghost btn-sm" style={{fontSize:11,color:'var(--green)',border:'1px solid var(--green)'}}
                      onClick={()=>{
                        const headers=['Date','Day','Target','Sale','%Ach','Walking','Bills','Qty','Con%','AUPT','AVPT','LY Sale','GOLY%','Scrap','CMP'];
                        const dataRows=dsrDays.map(d=>{
                          const m=dsrManual[d.dateKey]||{} as DsrManualEntry;
                          const t=dayTargets[d.dateKey]||0;
                          const pct=t&&d.sale?+(d.sale/t*100).toFixed(0):null;
                          const walking=m.walking||0, lySale=m.lySale||0;
                          const con=walking?+(d.bills/walking*100).toFixed(0):null;
                          const aupt=d.bills?+(d.qty/d.bills).toFixed(2):null;
                          const avpt=d.bills?+(d.sale/d.bills).toFixed(0):null;
                          const goly=lySale?+(((d.sale/lySale)-1)*100).toFixed(0):null;
                          return [
                            d.date.toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}),
                            d.day, t||'', d.sale||'', pct!=null?pct+'%':'',
                            walking||'', d.bills||'', d.qty||'',
                            con!=null?con+'%':'', aupt||'', avpt||'',
                            lySale||'', goly!=null?goly+'%':'',
                            m.scrap||'', m.cmp||''
                          ];
                        });
                        const mtdRow=['MTD','',
                          monthlyTarget||'', mtdSale||'',
                          monthlyTarget?+(mtdSale/monthlyTarget*100).toFixed(0)+'%':'',
                          '','',mtdQty||'','','',
                          mtdBills?+(mtdSale/mtdBills).toFixed(0):'',
                          '','','',
                          dsrDays.reduce((s,d)=>s+(dsrManual[d.dateKey]?.scrap||0),0)||'',
                          dsrDays.reduce((s,d)=>s+(dsrManual[d.dateKey]?.cmp||0),0)||''
                        ];
                        const ws=XLSX.utils.aoa_to_sheet([[`DSR — ${activeLabel}`],[],headers,...dataRows,[],mtdRow]);
                        ws['!cols']=[14,6,10,10,7,9,7,7,7,7,10,10,8,7,7].map(w=>({wch:w}));
                        const wb=XLSX.utils.book_new();
                        XLSX.utils.book_append_sheet(wb,ws,(activeLabel||'DSR').replace(/[:\/?*[\]]/g,'').substring(0,31));
                        XLSX.writeFile(wb,`DSR_${monthKey}.xlsx`);
                      }}>
                      ⬇ Download Excel
                    </button>
                  </div>
                )}
                <div className="tbl-wrap">
                  <table>
                    <thead><tr>{['Date','Day','Target','Sale','%Ach','Walking','Bills','Qty','Con%','AUPT','AVPT','LY Sale','GOLY','Scrap','CMP',''].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {dsrDays.map(d=>{
                        const m=dsrManual[d.dateKey]||{} as DsrManualEntry;
                        const dayTarget = dayTargets[d.dateKey] || 0;
                        const walking=m.walking||0, lySale=m.lySale||0;
                        const pctAch=dayTarget&&d.sale?(d.sale/dayTarget)*100:null;
                        const con=walking?(d.bills/walking)*100:null;
                        const aupt=d.bills?d.qty/d.bills:0;
                        const avpt=d.bills?d.sale/d.bills:0;
                        const goly=lySale?((d.sale/lySale)-1)*100:null;
                        const isEd=dsrEditing===d.dateKey;
                        const isFuture = d.date > today;
                        return (
                          <tr key={d.dateKey} style={{background:isEd?'rgba(29,78,216,0.06)':isFuture?'rgba(0,0,0,0.02)':undefined,opacity:isFuture?0.6:1}}>
                            <td style={{...td,fontWeight:600}}>{fmtDate(d.date)}</td>
                            <td style={{...td,color:'var(--text2)'}}>{d.day}</td>
                            <td style={{...tdR,color:'var(--text2)',fontStyle:isFuture?'italic':undefined}}>{dayTarget?dayTarget.toLocaleString('en-IN'):<span style={{color:'var(--text2)'}}>—</span>}</td>
                            {isEd?(<>
                              <td style={tdR}>{d.sale>0?`₹${d.sale.toLocaleString('en-IN',{maximumFractionDigits:0})}`:'—'}</td><td style={tdR}>—</td>
                              <td style={td}><input type="number" style={inp} value={dsrEdit.walking??m.walking??''} onChange={e=>setDsrEdit(p=>({...p,walking:+e.target.value}))}/></td>
                              <td style={tdR}>{d.bills||'—'}</td><td style={tdR}>{d.qty||'—'}</td>
                              <td style={tdR}>—</td><td style={tdR}>—</td><td style={tdR}>—</td>
                              <td style={td}><input type="number" style={inp} value={dsrEdit.lySale??m.lySale??''} onChange={e=>setDsrEdit(p=>({...p,lySale:+e.target.value}))}/></td>
                              <td style={tdR}>—</td>
                              <td style={td}><input type="number" style={inp} value={dsrEdit.scrap??m.scrap??''} onChange={e=>setDsrEdit(p=>({...p,scrap:+e.target.value}))}/></td>
                              <td style={td}><input type="number" style={inp} value={dsrEdit.cmp??m.cmp??''} onChange={e=>setDsrEdit(p=>({...p,cmp:+e.target.value}))}/></td>
                              <td style={td}>
                                <button type="button" onClick={()=>{saveDsrManual({...dsrManual,[d.dateKey]:{...m,...dsrEdit}as DsrManualEntry});setDsrEditing(null);setDsrEdit({});}} className="btn btn-brand btn-sm" style={{fontSize:11,marginRight:4}}>Save</button>
                                <button type="button" onClick={()=>{setDsrEditing(null);setDsrEdit({});}} className="btn btn-ghost btn-sm" style={{fontSize:11}}>✕</button>
                              </td>
                            </>):(<>
                              <td style={{...tdR,color:pctAch==null?'var(--text2)':d.sale===0?'var(--text2)':pctAch>=100?'var(--green)':pctAch>=80?'#d97706':'var(--red)',fontWeight:d.sale>0?600:400}}>{d.sale>0?`₹${d.sale.toLocaleString('en-IN',{maximumFractionDigits:0})}`:<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={{...tdR,color:pctAch==null?'var(--text2)':pctAch>=100?'var(--green)':pctAch>=80?'#d97706':'var(--red)'}}>{pctAch!=null?`${pctAch.toFixed(0)}%`:'—'}</td>
                              <td style={tdR}>{walking||<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={tdR}>{d.bills||<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={tdR}>{d.qty||<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={tdR}>{con!=null?`${con.toFixed(0)}%`:'—'}</td>
                              <td style={tdR}>{d.bills?aupt.toFixed(2):'—'}</td>
                              <td style={tdR}>{d.bills?`₹${avpt.toLocaleString('en-IN',{maximumFractionDigits:0})}`:'—'}</td>
                              <td style={tdR}>{lySale?`₹${lySale.toLocaleString('en-IN',{maximumFractionDigits:0})}`:<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={{...tdR,color:goly==null?'var(--text2)':goly>=0?'var(--green)':'var(--red)'}}>{goly!=null?`${goly>=0?'+':''}${goly.toFixed(0)}%`:'—'}</td>
                              <td style={tdR}>{m.scrap||<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={tdR}>{m.cmp||<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={td}>{!isFuture&&<button type="button" onClick={(e)=>{e.stopPropagation();setDsrEditing(d.dateKey);setDsrEdit({});}} className="btn btn-ghost btn-sm" style={{fontSize:11,minWidth:44,color:'var(--brand)'}}>Edit</button>}</td>
                            </>)}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr style={{background:'var(--bg2)',fontWeight:700}}>
                        <td style={td} colSpan={2}>MTD</td>
                        <td style={tdR}>{monthlyTarget?monthlyTarget.toLocaleString('en-IN'):'—'}</td>
                        <td style={tdR}>{mtdSale>0?`₹${mtdSale.toLocaleString('en-IN',{maximumFractionDigits:0})}`:'—'}</td>
                        <td style={{...tdR,color:monthlyTarget?(mtdSale/monthlyTarget*100>=100?'var(--green)':mtdSale/monthlyTarget*100>=80?'#d97706':'var(--red)'):'var(--text2)'}}>{monthlyTarget?`${(mtdSale/monthlyTarget*100).toFixed(0)}%`:'—'}</td>
                        <td style={tdR}>—</td>
                        <td style={tdR}>{mtdBills||'—'}</td><td style={tdR}>{mtdQty||'—'}</td>
                        <td style={tdR}>—</td>
                        <td style={tdR}>{mtdBills?(mtdQty/mtdBills).toFixed(2):'—'}</td>
                        <td style={tdR}>{mtdBills?`₹${(mtdSale/mtdBills).toLocaleString('en-IN',{maximumFractionDigits:0})}`:'—'}</td>
                        <td style={tdR}>—</td><td style={tdR}>—</td>
                        <td style={tdR}>{dsrDays.reduce((s,d)=>s+(dsrManual[d.dateKey]?.scrap||0),0)||'—'}</td>
                        <td style={tdR}>{dsrDays.reduce((s,d)=>s+(dsrManual[d.dateKey]?.cmp||0),0)||'—'}</td>
                        <td style={td}></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* ── Tab 7: Category Wise ── */}
      {activeTab === 7 && (() => {
        const cats=Array.from(new Set(salesRows.map(r=>r.Category).filter(Boolean))).sort();
        const fRows=selMonth==='All'?salesRows:salesRows.filter(r=>r.MonthKey===selMonth);
        const totalTy=fRows.reduce((s,r)=>s+r.GSV,0);
        const catData=cats.map(cat=>{
          const rs=fRows.filter(r=>r.Category===cat);
          const saleTy=rs.reduce((s,r)=>s+r.GSV,0), qtyTy=rs.reduce((s,r)=>s+r.Quantity,0);
          const man=catTargets[cat]||{saleLy:0,qtyLy:0,target:0};
          const saleGap=saleTy-man.saleLy, qtyGap=qtyTy-man.qtyLy;
          const l2l=man.saleLy?((saleTy-man.saleLy)/man.saleLy*100):null;
          const contrib=totalTy?(saleTy/totalTy*100):0;
          const achPct=man.target?(saleTy/man.target*100):null;
          return {cat,saleTy,qtyTy,man,saleGap,qtyGap,l2l,contrib,achPct};
        });
        const inp: React.CSSProperties={width:90,padding:'3px 6px',fontSize:12,borderRadius:4,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)'};
        return (
          <div style={card}>
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:4,gap:8}}>
              <div style={{fontWeight:700,fontSize:15}}>📋 Category Wise Sale — {!rows.length?'Upload ASR first':activeLabel}</div>
              {rows.length>0&&<button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                const exRows=catData.map(({cat,saleTy,qtyTy,man,saleGap,qtyGap,l2l,contrib,achPct})=>({'Category':cat,'Sale TY (₹)':Math.round(saleTy),'Qty TY':qtyTy,'Sale LY (₹)':man.saleLy||0,'Qty LY':man.qtyLy||0,'Sale Gap (₹)':man.saleLy?Math.round(saleGap):''as any,'Qty Gap':man.qtyLy?qtyGap:''as any,'L2L %':l2l!=null?+l2l.toFixed(1):''as any,'Contrib %':+contrib.toFixed(1),'Target':man.target||0,'Ach %':achPct!=null?+achPct.toFixed(0):''as any}));
                const ws=XLSX.utils.json_to_sheet(exRows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'CatWise');
                XLSX.writeFile(wb,`CatWise_${activeLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
              }}>⬇ Download Excel</button>}
            </div>
            {!rows.length?(
              <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>Upload Article Sale Report CSV to view category data.</div>
            ):(
              <div className="tbl-wrap">
                <table>
                  <thead><tr>{['Category','Sale TY','Qty TY','Sale LY ✎','Qty LY ✎','Sale Gap','Qty Gap','L2L%','Contrib%','Target ✎','Ach%',''].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {catData.map(({cat,saleTy,qtyTy,man,saleGap,qtyGap,l2l,contrib,achPct})=>{
                      const isEd=catEditing===cat;
                      const ev=catEditVals[cat]||man;
                      return (
                        <tr key={cat} style={{background:isEd?'rgba(29,78,216,0.10)':undefined,outline:isEd?'2px solid var(--brand)':undefined,outlineOffset:'-1px'}}>
                          <td style={{...td,fontWeight:600}}>{cat}</td>
                          <td style={tdR}>{fmtRs(saleTy)}</td><td style={tdR}>{qtyTy}</td>
                          {isEd?(<>
                            <td style={td}><input type="number" style={inp} value={ev.saleLy||''} onChange={e=>setCatEditVals(p=>({...p,[cat]:{...ev,saleLy:+e.target.value}}))}/></td>
                            <td style={td}><input type="number" style={inp} value={ev.qtyLy||''} onChange={e=>setCatEditVals(p=>({...p,[cat]:{...ev,qtyLy:+e.target.value}}))}/></td>
                            <td style={tdR}>—</td><td style={tdR}>—</td><td style={tdR}>—</td>
                            <td style={tdR}>{contrib.toFixed(1)}%</td>
                            <td style={td}><input type="number" style={inp} value={ev.target||''} onChange={e=>setCatEditVals(p=>({...p,[cat]:{...ev,target:+e.target.value}}))}/></td>
                            <td style={tdR}>—</td>
                            <td style={td}>
                              <button type="button" onClick={()=>{saveCatTargets({...catTargets,[cat]:catEditVals[cat]||man});setCatEditing(null);}} className="btn btn-brand btn-sm" style={{fontSize:11,marginRight:4}}>Save</button>
                              <button type="button" onClick={()=>setCatEditing(null)} className="btn btn-ghost btn-sm" style={{fontSize:11}}>✕</button>
                            </td>
                          </>):(<>
                            <td style={tdR}>{man.saleLy?fmtRs(man.saleLy):<span style={{color:'var(--text2)'}}>—</span>}</td>
                            <td style={tdR}>{man.qtyLy||<span style={{color:'var(--text2)'}}>—</span>}</td>
                            <td style={{...tdR,color:saleGap>=0?'var(--green)':'var(--red)'}}>{man.saleLy?fmtRs(saleGap):'—'}</td>
                            <td style={{...tdR,color:qtyGap>=0?'var(--green)':'var(--red)'}}>{man.qtyLy?(qtyGap>=0?'+':'')+qtyGap:'—'}</td>
                            <td style={{...tdR,color:l2l==null?'var(--text2)':l2l>=0?'var(--green)':'var(--red)'}}>{l2l!=null?`${l2l>=0?'+':''}${l2l.toFixed(1)}%`:'—'}</td>
                            <td style={tdR}>{contrib.toFixed(1)}%</td>
                            <td style={tdR}>{man.target?man.target.toLocaleString('en-IN'):<span style={{color:'var(--text2)'}}>—</span>}</td>
                            <td style={{...tdR,color:achPct==null?'var(--text2)':achPct>=100?'var(--green)':achPct>=80?'#d97706':'var(--red)'}}>{achPct!=null?`${achPct.toFixed(0)}%`:'—'}</td>
                            <td style={td}><button type="button" onClick={(e)=>{e.stopPropagation();setCatEditing(cat);setCatEditVals(p=>({...p,[cat]:{...man}}));}} className="btn btn-ghost btn-sm" style={{fontSize:11,minWidth:44,color:'var(--brand)'}}>Edit</button></td>
                          </>)}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr style={{background:'var(--bg2)',fontWeight:700}}>
                      <td style={td}>Total</td>
                      <td style={tdR}>{fmtRs(catData.reduce((s,c)=>s+c.saleTy,0))}</td>
                      <td style={tdR}>{catData.reduce((s,c)=>s+c.qtyTy,0)}</td>
                      <td style={tdR}>{catData.some(c=>c.man.saleLy)?fmtRs(catData.reduce((s,c)=>s+c.man.saleLy,0)):'—'}</td>
                      <td style={tdR}>{catData.some(c=>c.man.qtyLy)?catData.reduce((s,c)=>s+c.man.qtyLy,0):'—'}</td>
                      <td colSpan={4} style={td}></td>
                      <td style={tdR}>{catData.some(c=>c.man.target)?catData.reduce((s,c)=>s+c.man.target,0).toLocaleString('en-IN'):'—'}</td>
                      <td colSpan={2} style={td}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Tab 8: Staff Wise ── */}
      {activeTab === 8 && (() => {
        const staffMonths=Array.from(new Set(salesRows.map(r=>r.MonthKey))).sort();
        const fRows=staffSelMonth==='All'?salesRows:salesRows.filter(r=>r.MonthKey===staffSelMonth);
        const stData=buildStaffStats(fRows).map(s=>{
          const man=staffTargets[s.name]||{target:0,lySale:0};
          const achPct=man.target?(s.gsv/man.target*100):null;
          const backlog=man.target?s.gsv-man.target:null;
          const goly=man.lySale?((s.gsv/man.lySale)-1)*100:null;
          return {...s,man,achPct,backlog,goly};
        });
        const inp: React.CSSProperties={width:90,padding:'3px 6px',fontSize:12,borderRadius:4,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)'};
        const swLabel=staffSelMonth==='All'?'All Months':monthLabel(staffSelMonth);

        // ── Multi-month matrix data ──
        // grid[staffName][monthKey] = {gsv, bills, qty}
        const allStaff=Array.from(new Set(salesRows.map(r=>r.SalesPerson))).filter(Boolean).sort();
        type MCell={gsv:number;bills:Set<string>;qty:number};
        const grid:Record<string,Record<string,MCell>>={};
        for(const sp of allStaff) grid[sp]={};
        for(const r of salesRows){
          if(!grid[r.SalesPerson]) grid[r.SalesPerson]={};
          if(!grid[r.SalesPerson][r.MonthKey]) grid[r.SalesPerson][r.MonthKey]={gsv:0,bills:new Set(),qty:0};
          grid[r.SalesPerson][r.MonthKey].gsv+=r.GSV;
          grid[r.SalesPerson][r.MonthKey].bills.add(r.InvoiceNumber);
          grid[r.SalesPerson][r.MonthKey].qty+=r.Quantity;
        }
        const monthTotals:Record<string,{gsv:number;bills:Set<string>;qty:number}>={};
        for(const mk of staffMonths){
          monthTotals[mk]={gsv:0,bills:new Set(),qty:0};
          for(const sp of allStaff){
            const c=grid[sp]?.[mk];
            if(c){monthTotals[mk].gsv+=c.gsv;c.bills.forEach(b=>monthTotals[mk].bills.add(b));monthTotals[mk].qty+=c.qty;}
          }
        }

        return (
          <div style={card}>
            {/* ── Header row ── */}
            <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:8,marginBottom:10}}>
              <div style={{display:'flex',alignItems:'center',gap:8,flexWrap:'wrap',flexShrink:0}}>
                <div style={{fontWeight:700,fontSize:15}}>👥 Staff Wise Performance{staffViewMode==='single'?` — ${!rows.length?'Upload ASR first':swLabel}`:staffViewMode==='multi'?' — Multi-Month Matrix':' — Staff Drill Down'}</div>
                {rows.length>0&&staffViewMode==='single'&&<button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                  const exRows=stData.map(s=>({'Name':s.name,'GSV (₹)':Math.round(s.gsv),'Bills':s.bills,'Qty':s.qty,'AVPT (₹)':Math.round(s.avpt),'AUPT':+s.aupt.toFixed(2),'Target':s.man.target||0,'Ach %':s.achPct!=null?+s.achPct.toFixed(0):''as any,'Backlog (₹)':s.backlog!=null?Math.round(s.backlog):''as any,'YoY %':s.goly!=null?+s.goly.toFixed(1):''as any}));
                  const ws=XLSX.utils.json_to_sheet(exRows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'StaffWise');
                  XLSX.writeFile(wb,`StaffWise_${swLabel.replace(/[^a-z0-9]/gi,'_')}.xlsx`);
                }}>⬇ Excel</button>}
                {rows.length>0&&staffViewMode==='multi'&&<button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                  const exRows=allStaff.map(sp=>{const row:Record<string,string|number>={'Staff':sp};staffMonths.forEach(mk=>{const c=grid[sp]?.[mk];row[`${monthLabel(mk)} GSV`]=c?Math.round(c.gsv):0;row[`${monthLabel(mk)} Bills`]=c?c.bills.size:0;});return row;});
                  const ws=XLSX.utils.json_to_sheet(exRows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'MultiMonth');
                  XLSX.writeFile(wb,'StaffWise_AllMonths.xlsx');
                }}>⬇ Excel</button>}
              </div>
              {rows.length>0&&(
                <div style={{display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}}>
                  <button onClick={()=>setStaffViewMode('single')} className={`btn btn-sm ${staffViewMode==='single'?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>📋 Single Month</button>
                  <button onClick={()=>setStaffViewMode('multi')} className={`btn btn-sm ${staffViewMode==='multi'?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>📅 All Months</button>
                  <button onClick={()=>setStaffViewMode('drill')} className={`btn btn-sm ${staffViewMode==='drill'?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>🔍 Staff Drill Down</button>
                </div>
              )}
            </div>

            {!rows.length?(
              <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>Upload Article Sale Report CSV to view staff data.</div>
            ):staffViewMode==='drill'?(
              /* ── Staff Drill Down: pick a staff, see Category × Month pivot ── */
              (() => {
                const allStaffList=Array.from(new Set(salesRows.map(r=>r.SalesPerson))).filter(Boolean).sort();
                const drillRows=staffDrillStaff?salesRows.filter(r=>r.SalesPerson===staffDrillStaff):[];
                const drillMonths=Array.from(new Set(drillRows.map(r=>r.MonthKey))).sort();
                // pivot: category → month → {gsv, bills, qty}
                type DC={gsv:number;bills:Set<string>;qty:number};
                const pivot:Record<string,Record<string,DC>>={};
                for(const r of drillRows){
                  if(!pivot[r.Category]) pivot[r.Category]={};
                  if(!pivot[r.Category][r.MonthKey]) pivot[r.Category][r.MonthKey]={gsv:0,bills:new Set(),qty:0};
                  pivot[r.Category][r.MonthKey].gsv+=r.GSV;
                  pivot[r.Category][r.MonthKey].bills.add(r.InvoiceNumber);
                  pivot[r.Category][r.MonthKey].qty+=r.Quantity;
                }
                const drillCats=Object.keys(pivot).sort();
                // category totals
                const catTotals:Record<string,{gsv:number;bills:Set<string>;qty:number}>={};
                for(const cat of drillCats){
                  catTotals[cat]={gsv:0,bills:new Set(),qty:0};
                  for(const mk of drillMonths){const c=pivot[cat]?.[mk];if(c){catTotals[cat].gsv+=c.gsv;c.bills.forEach(b=>catTotals[cat].bills.add(b));catTotals[cat].qty+=c.qty;}}
                }
                // month totals
                const mTotals:Record<string,{gsv:number;bills:Set<string>;qty:number}>={};
                for(const mk of drillMonths){
                  mTotals[mk]={gsv:0,bills:new Set(),qty:0};
                  for(const cat of drillCats){const c=pivot[cat]?.[mk];if(c){mTotals[mk].gsv+=c.gsv;c.bills.forEach(b=>mTotals[mk].bills.add(b));mTotals[mk].qty+=c.qty;}}
                }
                const grandTotal={gsv:drillRows.reduce((s,r)=>s+r.GSV,0),bills:new Set(drillRows.map(r=>r.InvoiceNumber)),qty:drillRows.reduce((s,r)=>s+r.Quantity,0)};
                return (
                  <div>
                    {/* Staff selector */}
                    <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14,flexWrap:'wrap'}}>
                      <span style={{fontSize:13,fontWeight:600,color:'var(--text2)'}}>Select Staff:</span>
                      <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                        {allStaffList.map(sp=>(
                          <button key={sp} onClick={()=>setStaffDrillStaff(staffDrillStaff===sp?'':sp)}
                            className={`btn btn-sm ${staffDrillStaff===sp?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>{sp}</button>
                        ))}
                      </div>
                    </div>
                    {!staffDrillStaff?(
                      <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>Select a staff member above to see their Category × Month breakdown.</div>
                    ):drillCats.length===0?(
                      <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>No sales data found for {staffDrillStaff}.</div>
                    ):(
                      <div className="tbl-wrap">
                        <table>
                          <thead>
                            <tr>
                              <th style={{...th,position:'sticky',left:0,background:'var(--bg1)',zIndex:2,minWidth:140}}>Category</th>
                              {drillMonths.map(mk=><th key={mk} style={{...th,minWidth:110,textAlign:'right'}}>{monthLabel(mk)}</th>)}
                              <th style={{...th,minWidth:110,textAlign:'right',borderLeft:'2px solid var(--border)'}}>Total</th>
                            </tr>
                            <tr>
                              <td style={{...td,position:'sticky',left:0,background:'var(--bg1)',zIndex:2,fontSize:10,color:'var(--text2)',fontStyle:'italic'}}>₹ sale · bills · qty</td>
                              {drillMonths.map(mk=><td key={mk} style={{...tdR,fontSize:10,color:'var(--text2)',fontStyle:'italic'}}>₹ sale · bills · qty</td>)}
                              <td style={{...tdR,fontSize:10,color:'var(--text2)',fontStyle:'italic',borderLeft:'2px solid var(--border)'}}>₹ sale · bills · qty</td>
                            </tr>
                          </thead>
                          <tbody>
                            {drillCats.map(cat=>(
                              <tr key={cat}>
                                <td style={{...td,fontWeight:600,position:'sticky',left:0,background:'var(--bg1)',zIndex:1}}>{cat}</td>
                                {drillMonths.map(mk=>{
                                  const c=pivot[cat]?.[mk];
                                  return (
                                    <td key={mk} style={{...tdR,background:c&&c.gsv>0?'rgba(29,78,216,0.04)':undefined}}>
                                      {c&&c.gsv>0?(
                                        <>
                                          <div style={{fontWeight:600,fontSize:12}}>{fmtRs(c.gsv)}</div>
                                          <div style={{fontSize:10,color:'var(--text2)',marginTop:1}}>{c.bills.size} bills · {c.qty} qty</div>
                                        </>
                                      ):<span style={{color:'var(--text2)',fontSize:12}}>—</span>}
                                    </td>
                                  );
                                })}
                                <td style={{...tdR,borderLeft:'2px solid var(--border)',background:'rgba(29,78,216,0.07)'}}>
                                  <div style={{fontWeight:700,fontSize:12}}>{fmtRs(catTotals[cat].gsv)}</div>
                                  <div style={{fontSize:10,color:'var(--text2)',marginTop:1}}>{catTotals[cat].bills.size} bills · {catTotals[cat].qty} qty</div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr style={{background:'var(--bg2)',fontWeight:700}}>
                              <td style={{...td,position:'sticky',left:0,background:'var(--bg2)',zIndex:1}}>{staffDrillStaff} Total</td>
                              {drillMonths.map(mk=>(
                                <td key={mk} style={tdR}>
                                  <div style={{fontSize:12}}>{fmtRs(mTotals[mk].gsv)}</div>
                                  <div style={{fontSize:10,color:'var(--text2)',fontWeight:400,marginTop:1}}>{mTotals[mk].bills.size} bills · {mTotals[mk].qty} qty</div>
                                </td>
                              ))}
                              <td style={{...tdR,borderLeft:'2px solid var(--border)'}}>
                                <div style={{fontSize:12}}>{fmtRs(grandTotal.gsv)}</div>
                                <div style={{fontSize:10,color:'var(--text2)',fontWeight:400,marginTop:1}}>{grandTotal.bills.size} bills · {grandTotal.qty} qty</div>
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()
            ):staffViewMode==='single'?(
              <>
                {/* Single-month selector */}
                <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:12}}>
                  <button onClick={()=>setStaffSelMonth('All')} className={`btn btn-sm ${staffSelMonth==='All'?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>All</button>
                  {staffMonths.map(mk=>(
                    <button key={mk} onClick={()=>setStaffSelMonth(staffSelMonth===mk?'All':mk)} className={`btn btn-sm ${staffSelMonth===mk?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>{monthLabel(mk)}</button>
                  ))}
                </div>
                <div className="tbl-wrap">
                  <table>
                    <thead><tr>{['Staff','Target ✎','Sale','Ach%','Backlog','Bills','Qty','AUPT','AVPT','LY Sale ✎','GOLY',''].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {stData.map(s=>{
                        const isEd=staffEditing===s.name;
                        const ev=staffEditVals[s.name]||s.man;
                        return (
                          <tr key={s.name} style={{background:isEd?'rgba(29,78,216,0.10)':undefined}}>
                            <td style={{...td,fontWeight:600}}>{s.name}</td>
                            {isEd?(<>
                              <td style={td}><input type="number" style={inp} value={ev.target||''} onChange={e=>setStaffEditVals(p=>({...p,[s.name]:{...ev,target:+e.target.value}}))}/></td>
                              <td style={tdR}>{fmtRs(s.gsv)}</td>
                              <td style={tdR}>—</td><td style={tdR}>—</td>
                              <td style={tdR}>{s.bills}</td><td style={tdR}>{s.qty}</td>
                              <td style={tdR}>{s.aupt.toFixed(2)}</td><td style={tdR}>{fmtRs(s.avpt)}</td>
                              <td style={td}><input type="number" style={inp} value={ev.lySale||''} onChange={e=>setStaffEditVals(p=>({...p,[s.name]:{...ev,lySale:+e.target.value}}))}/></td>
                              <td style={tdR}>—</td>
                              <td style={td}>
                                <button type="button" onClick={()=>{saveStaffTargets({...staffTargets,[s.name]:staffEditVals[s.name]||s.man});setStaffEditing(null);}} className="btn btn-brand btn-sm" style={{fontSize:11,marginRight:4}}>Save</button>
                                <button type="button" onClick={()=>setStaffEditing(null)} className="btn btn-ghost btn-sm" style={{fontSize:11}}>✕</button>
                              </td>
                            </>):(<>
                              <td style={tdR}>{s.man.target?s.man.target.toLocaleString('en-IN'):<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={tdR}>{fmtRs(s.gsv)}</td>
                              <td style={{...tdR,color:s.achPct==null?'var(--text2)':s.achPct>=100?'var(--green)':s.achPct>=80?'#d97706':'var(--red)'}}>{s.achPct!=null?`${s.achPct.toFixed(0)}%`:'—'}</td>
                              <td style={{...tdR,color:s.backlog==null?'var(--text2)':s.backlog>=0?'var(--green)':'var(--red)'}}>{s.backlog!=null?(s.backlog>=0?'+':'-')+fmtRs(Math.abs(s.backlog)):'—'}</td>
                              <td style={tdR}>{s.bills}</td><td style={tdR}>{s.qty}</td>
                              <td style={{...tdR,color:s.aupt>=4?'var(--green)':'var(--text1)'}}>{s.aupt.toFixed(2)}</td>
                              <td style={tdR}>{fmtRs(s.avpt)}</td>
                              <td style={tdR}>{s.man.lySale?fmtRs(s.man.lySale):<span style={{color:'var(--text2)'}}>—</span>}</td>
                              <td style={{...tdR,color:s.goly==null?'var(--text2)':s.goly>=0?'var(--green)':'var(--red)'}}>{s.goly!=null?`${s.goly>=0?'+':''}${s.goly.toFixed(0)}%`:'—'}</td>
                              <td style={td}><button type="button" onClick={(e)=>{e.stopPropagation();setStaffEditing(s.name);setStaffEditVals(p=>({...p,[s.name]:{...s.man}}));}} className="btn btn-ghost btn-sm" style={{fontSize:11,minWidth:44,color:'var(--brand)'}}>Edit</button></td>
                            </>)}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr style={{background:'var(--bg2)',fontWeight:700}}>
                        <td style={td}>Store Total</td>
                        <td style={tdR}>{Object.values(staffTargets).some(v=>v.target)?Object.values(staffTargets).reduce((s,v)=>s+(v.target||0),0).toLocaleString('en-IN'):'—'}</td>
                        <td style={tdR}>{fmtRs(stData.reduce((s,x)=>s+x.gsv,0))}</td>
                        <td colSpan={2} style={td}></td>
                        <td style={tdR}>{stData.reduce((s,x)=>s+x.bills,0)}</td>
                        <td style={tdR}>{stData.reduce((s,x)=>s+x.qty,0)}</td>
                        <td colSpan={5} style={td}></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            ):(
              /* ── All Months: staff selector + month-wise detail ── */
              <div>
                {/* Staff filter */}
                <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:14,flexWrap:'wrap'}}>
                  <span style={{fontSize:12,fontWeight:600,color:'var(--text2)'}}>Staff:</span>
                  {allStaff.map(sp=>(
                    <button key={sp} onClick={()=>setStaffDrillStaff(staffDrillStaff===sp?'':sp)}
                      className={`btn btn-sm ${staffDrillStaff===sp?'btn-brand':'btn-ghost'}`} style={{fontSize:12}}>{sp}</button>
                  ))}
                </div>
                {!staffDrillStaff?(
                  <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>
                    👆 Select a staff member above to see their month-wise performance.
                  </div>
                ):(()=>{
                  const spRows=salesRows.filter(r=>r.SalesPerson===staffDrillStaff);
                  const spMonths=Array.from(new Set(spRows.map(r=>r.MonthKey))).sort();
                  const mStats=spMonths.map(mk=>{
                    const mr=spRows.filter(r=>r.MonthKey===mk);
                    const billSet=new Set(mr.map(r=>r.InvoiceNumber));
                    const gsv=mr.reduce((s,r)=>s+r.GSV,0);
                    const qty=mr.reduce((s,r)=>s+r.Quantity,0);
                    return {mk,gsv,bills:billSet.size,qty,aupt:billSet.size?qty/billSet.size:0,avpt:billSet.size?gsv/billSet.size:0};
                  });
                  const withMoM=mStats.map((m,i)=>({...m,mom:i===0||!mStats[i-1].gsv?null:((m.gsv/mStats[i-1].gsv)-1)*100}));
                  const totalBillSet=new Set(spRows.map(r=>r.InvoiceNumber));
                  const totGsv=spRows.reduce((s,r)=>s+r.GSV,0);
                  const totQty=spRows.reduce((s,r)=>s+r.Quantity,0);
                  const totBills=totalBillSet.size;
                  // LY sale from stored targets
                  const lySale=staffTargets[staffDrillStaff]?.lySale||0;
                  const goly=lySale?(((totGsv/lySale)-1)*100):null;
                  return (
                    <div className="tbl-wrap">
                      <table>
                        <thead>
                          <tr>{['Month','Sale','Bills','Qty','AUPT','AVPT','MoM Growth'].map(h=><th key={h} style={h==='Month'?th:{...th,textAlign:'right'}}>{h}</th>)}</tr>
                        </thead>
                        <tbody>
                          {withMoM.map(m=>(
                            <tr key={m.mk}>
                              <td style={{...td,fontWeight:600}}>{monthLabel(m.mk)}</td>
                              <td style={tdR}>{fmtRs(m.gsv)}</td>
                              <td style={tdR}>{m.bills}</td>
                              <td style={tdR}>{m.qty}</td>
                              <td style={{...tdR,color:m.aupt>=4?'var(--green)':'var(--text1)'}}>{m.aupt.toFixed(2)}</td>
                              <td style={tdR}>{fmtRs(m.avpt)}</td>
                              <td style={{...tdR,fontWeight:600,color:m.mom==null?'var(--text2)':m.mom>=0?'var(--green)':'var(--red)'}}>
                                {m.mom==null?'—':`${m.mom>=0?'+':''}${m.mom.toFixed(1)}%`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr style={{background:'var(--bg2)',fontWeight:700}}>
                            <td style={td}>Total / Overall</td>
                            <td style={tdR}>{fmtRs(totGsv)}</td>
                            <td style={tdR}>{totBills}</td>
                            <td style={tdR}>{totQty}</td>
                            <td style={{...tdR,color:totBills&&totQty/totBills>=4?'var(--green)':'var(--text1)'}}>{totBills?(totQty/totBills).toFixed(2):'—'}</td>
                            <td style={tdR}>{totBills?fmtRs(totGsv/totBills):'—'}</td>
                            <td style={{...tdR,color:goly==null?'var(--text2)':goly>=0?'var(--green)':'var(--red)'}}>
                              {goly!=null?`GOLY: ${goly>=0?'+':''}${goly.toFixed(1)}%`:(lySale?'—':'Set LY Sale in Edit')}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Tab 9: Loss of Sale ── */}
      {activeTab === 9 && (
        <div>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
            <div style={{fontWeight:700,fontSize:15}}>😞 Loss of Sale Tracker <span style={{fontSize:12,color:'var(--text2)',fontWeight:400}}>({losRows.length} entries)</span></div>
            <div style={{display:'flex',gap:8}}>
              {losRows.length>0&&<button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                let exp=[...losRows].reverse();
                if(losFilterDateFrom) exp=exp.filter(r=>r.date>=losFilterDateFrom);
                if(losFilterDateTo) exp=exp.filter(r=>r.date<=losFilterDateTo);
                if(losFilterCat) exp=exp.filter(r=>r.category===losFilterCat);
                if(losFilterSub) exp=exp.filter(r=>r.subCategory===losFilterSub);
                if(losFilterAge) exp=exp.filter(r=>r.ageGroup===losFilterAge);
                const exRows=exp.map(r=>({'Date':r.date,'Customer':r.customerName||'','Contact':r.contactNo||'','Category':r.category||'','Sub Category':r.subCategory||'','Type':r.typeLevel||'','Age Group':r.ageGroup||'','Gender':r.gender||'','Price Range':r.priceRange||'','Requirement':r.requirement||'','Remark':r.remark||'','Status':r.status||'','Staff':r.staffName||'','Follow Up':r.followUpDate||''}));
                const ws=XLSX.utils.json_to_sheet(exRows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'LossOfSale');
                XLSX.writeFile(wb,'LossOfSale.xlsx');
              }}>⬇ Download Excel</button>}
              <button onClick={()=>setShowLosForm(true)} className="btn btn-brand btn-sm">+ Add Entry</button>
            </div>
          </div>
          {showLosForm && (() => {
            const losCats = Array.from(new Set(salesRows.map(r=>r.Category).filter(Boolean))).sort() as string[];
            const losSubs = (losForm.category
              ? salesRows.filter(r=>r.Category===losForm.category)
              : salesRows
            ).reduce((acc,r)=>{if(r.SubCategory&&!acc.includes(r.SubCategory))acc.push(r.SubCategory);return acc;},[] as string[]).sort();
            const losTypeOpts = Array.from(new Set(losRows.map(r=>r.typeLevel).filter(Boolean))).sort() as string[];
            const selStyle:React.CSSProperties = {width:'100%',padding:'6px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)',boxSizing:'border-box'};
            const inpStyle:React.CSSProperties = {width:'100%',padding:'6px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)',boxSizing:'border-box'};
            return (
              <div style={{...card,border:'2px solid var(--brand)',marginBottom:16}}>
                <div style={{fontWeight:700,fontSize:13,marginBottom:12}}>New Loss of Sale Entry</div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:10}}>
                  {/* Static inputs: date, customer, contact */}
                  {([['date','Date','date'],['customerName','Customer Name','text'],['contactNo','Contact No','tel']] as [keyof LosEntry,string,string][]).map(([key,label,type])=>(
                    <div key={key}>
                      <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>{label}</label>
                      <input type={type} value={(losForm as any)[key]||''} onChange={e=>setLosForm(p=>({...p,[key]:e.target.value}))} style={inpStyle}/>
                    </div>
                  ))}
                  {/* Category dropdown from ASR data */}
                  <div>
                    <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>Category</label>
                    <select value={losForm.category||''} onChange={e=>setLosForm(p=>({...p,category:e.target.value,subCategory:''}))} style={selStyle}>
                      <option value="">— select —</option>
                      {losCats.map(c=><option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  {/* Sub Category dropdown — cascades from selected category */}
                  <div>
                    <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>Sub Category</label>
                    <select value={losForm.subCategory||''} onChange={e=>setLosForm(p=>({...p,subCategory:e.target.value}))} style={selStyle}>
                      <option value="">— select —</option>
                      {losSubs.map(s=><option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  {/* Type Level — text with datalist from existing entries */}
                  <div>
                    <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>Type Level</label>
                    <input list="los-type-opts" value={losForm.typeLevel||''} onChange={e=>setLosForm(p=>({...p,typeLevel:e.target.value}))} placeholder="Type or select..." style={inpStyle}/>
                    <datalist id="los-type-opts">{losTypeOpts.map(t=><option key={t} value={t}/>)}</datalist>
                  </div>
                  {/* Remaining fields */}
                  {/* Age Group dropdown */}
                  <div>
                    <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>Age Group</label>
                    <select value={losForm.ageGroup||''} onChange={e=>setLosForm(p=>({...p,ageGroup:e.target.value}))} style={selStyle}>
                      <option value="">— select —</option>
                      {['0-3 Months','3-6 Months','6-12 Months','1-2 Years','2-3 Years','3-4 Years','4-5 Years','5-6 Years','6-8 Years','8-10 Years','10-12 Years','12-14 Years','14+ Years'].map(ag=><option key={ag} value={ag}>{ag}</option>)}
                    </select>
                  </div>
                  {([['gender','Gender','text'],['priceRange','Price Range','text'],['staffName','Staff Name','text'],['followUpDate','Follow Up Date','date']] as [keyof LosEntry,string,string][]).map(([key,label,type])=>(
                    <div key={key}>
                      <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>{label}</label>
                      <input type={type} value={(losForm as any)[key]||''} onChange={e=>setLosForm(p=>({...p,[key]:e.target.value}))} style={inpStyle}/>
                    </div>
                  ))}
                </div>
                {[['requirement','Customer Requirement'],['remark','Remark by Store Manager']].map(([key,label])=>(
                  <div key={key} style={{marginTop:10}}>
                    <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>{label}</label>
                    <textarea value={(losForm as any)[key]||''} onChange={e=>setLosForm(p=>({...p,[key]:e.target.value}))}
                      rows={2} style={{width:'100%',padding:'6px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)',resize:'vertical',boxSizing:'border-box'}}/>
                  </div>
                ))}
                <div style={{marginTop:10}}>
                  <label style={{fontSize:11,color:'var(--text2)',fontWeight:600,display:'block',marginBottom:3}}>Status</label>
                  <select value={losForm.status||''} onChange={e=>setLosForm(p=>({...p,status:e.target.value}))}
                    style={{padding:'6px 10px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)'}}>
                    <option value="">— select —</option>
                    {['Gap','Fulfilled','Pending','Follow Up'].map(s=><option key={s}>{s}</option>)}
                  </select>
                </div>
                <div style={{display:'flex',gap:8,marginTop:14}}>
                  <button onClick={()=>{const e:LosEntry={id:Date.now().toString(),store:'FC',...losForm}as LosEntry;saveLosRows([...losRows,e]);setLosForm({});setShowLosForm(false);}} className="btn btn-brand btn-sm">Save Entry</button>
                  <button onClick={()=>{setLosForm({});setShowLosForm(false);}} className="btn btn-ghost btn-sm">Cancel</button>
                </div>
              </div>
            );
          })()}
          {/* ── Filter bar ── */}
          <div style={{...card,marginBottom:12,padding:'10px 14px'}}>
            <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center'}}>
              <span style={{fontSize:12,fontWeight:600,color:'var(--text2)'}}>🔍 Filter:</span>
              <input type="date" value={losFilterDateFrom} onChange={e=>setLosFilterDateFrom(e.target.value)} title="From date"
                style={{padding:'5px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg1)',color:'var(--text1)'}}/>
              <span style={{fontSize:12,color:'var(--text2)'}}>→</span>
              <input type="date" value={losFilterDateTo} onChange={e=>setLosFilterDateTo(e.target.value)} title="To date"
                style={{padding:'5px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg1)',color:'var(--text1)'}}/>
              <select value={losFilterCat} onChange={e=>{setLosFilterCat(e.target.value);setLosFilterSub('');}}
                style={{padding:'5px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg1)',color:'var(--text1)'}}>
                <option value="">All Categories</option>
                {Array.from(new Set([...salesRows.map(r=>r.Category),...losRows.map(r=>r.category)].filter(Boolean))).sort().map(c=><option key={c} value={c}>{c}</option>)}
              </select>
              <select value={losFilterSub} onChange={e=>setLosFilterSub(e.target.value)}
                style={{padding:'5px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg1)',color:'var(--text1)'}}>
                <option value="">All Sub-Categories</option>
                {Array.from(new Set(
                  (losFilterCat
                    ? [...salesRows.filter(r=>r.Category===losFilterCat).map(r=>r.SubCategory),...losRows.filter(r=>r.category===losFilterCat).map(r=>r.subCategory)]
                    : [...salesRows.map(r=>r.SubCategory),...losRows.map(r=>r.subCategory)]
                  ).filter(Boolean)
                )).sort().map(s=><option key={s} value={s}>{s}</option>)}
              </select>
              <select value={losFilterAge} onChange={e=>setLosFilterAge(e.target.value)}
                style={{padding:'5px 8px',fontSize:12,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg1)',color:'var(--text1)'}}>
                <option value="">All Age Groups</option>
                {Array.from(new Set(losRows.map(r=>r.ageGroup).filter(Boolean))).sort().map(a=><option key={a} value={a}>{a}</option>)}
              </select>
              {(losFilterCat||losFilterSub||losFilterDateFrom||losFilterDateTo||losFilterAge)&&(
                <button onClick={()=>{setLosFilterCat('');setLosFilterSub('');setLosFilterDateFrom('');setLosFilterDateTo('');setLosFilterAge('');}} className="btn btn-ghost btn-sm" style={{fontSize:11}}>✕ Clear</button>
              )}
            </div>
          </div>
          {/* ── Entries table ── */}
          <div style={card}>
            {(() => {
              let filtered=[...losRows].reverse();
              if(losFilterDateFrom) filtered=filtered.filter(r=>r.date>=losFilterDateFrom);
              if(losFilterDateTo) filtered=filtered.filter(r=>r.date<=losFilterDateTo);
              if(losFilterCat) filtered=filtered.filter(r=>r.category===losFilterCat);
              if(losFilterSub) filtered=filtered.filter(r=>r.subCategory===losFilterSub);
              if(losFilterAge) filtered=filtered.filter(r=>r.ageGroup===losFilterAge);
              return filtered.length===0?(
                <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>
                  {losRows.length===0?'No entries yet. Click "+ Add Entry" to record a customer loss of sale.':`No entries match the selected filters. (${losRows.length} total)`}
                </div>
              ):(
                <div className="tbl-wrap">
                  <table>
                    <thead><tr>{['Date','Customer','Contact','Category','Sub Cat','Type','Age','Gender','Price','Requirement','Remark','Status','Staff','Follow Up',''].map(h=><th key={h} style={th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {filtered.map(r=>(
                        <tr key={r.id}>
                          <td style={td}>{r.date}</td>
                          <td style={{...td,fontWeight:600}}>{r.customerName}</td>
                          <td style={td}>{r.contactNo}</td>
                          <td style={td}>{r.category}</td>
                          <td style={td}>{r.subCategory}</td>
                          <td style={td}>{r.typeLevel}</td>
                          <td style={td}>{r.ageGroup}</td>
                          <td style={td}>{r.gender}</td>
                          <td style={td}>{r.priceRange}</td>
                          <td style={{...td,maxWidth:180,whiteSpace:'normal'}}>{r.requirement}</td>
                          <td style={{...td,maxWidth:150,whiteSpace:'normal',color:'var(--text2)'}}>{r.remark}</td>
                          <td style={td}><span style={{padding:'2px 8px',borderRadius:12,fontSize:11,fontWeight:700,background:r.status==='Gap'?'rgba(239,68,68,0.12)':r.status==='Fulfilled'?'rgba(16,185,129,0.12)':'rgba(245,158,11,0.12)',color:r.status==='Gap'?'var(--red)':r.status==='Fulfilled'?'var(--green)':'#d97706'}}>{r.status||'—'}</span></td>
                          <td style={td}>{r.staffName}</td>
                          <td style={td}>{r.followUpDate}</td>
                          <td style={td}><button onClick={()=>saveLosRows(losRows.filter(x=>x.id!==r.id))} className="btn btn-ghost btn-sm" style={{fontSize:11,color:'var(--red)'}}>✕</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* ── Tab 10: CMP Tracker ── */}
      {activeTab === 10 && (() => {
        const [y,mo]=cmpMonth.split('-').map(Number);
        const daysInMonth=new Date(y,mo,0).getDate();
        const DNAMES=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
        const days=Array.from({length:daysInMonth},(_,i)=>{
          const d=new Date(y,mo-1,i+1);
          return {day:i+1,dayName:DNAMES[d.getDay()],key:d.toISOString().slice(0,10)};
        });
        const total=days.reduce((s,d)=>s+(cmpData[d.key]||0),0);
        const filled=days.filter(d=>cmpData[d.key]!==undefined).length;
        const startDow=new Date(y,mo-1,1).getDay();
        return (
          <div>
            <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:16,flexWrap:'wrap'}}>
              <div style={{fontWeight:700,fontSize:15}}>🎯 CMP Tracker</div>
              <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>{
                const exRows=days.map(({day,dayName,key})=>({'Day':day,'Day Name':dayName,'Date':key,'CMP':cmpData[key]??''}));
                exRows.push({'Day':''as any,'Day Name':'TOTAL','Date':'','CMP':total});
                const ws=XLSX.utils.json_to_sheet(exRows);const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'CMP');
                XLSX.writeFile(wb,`CMP_${cmpMonth}.xlsx`);
              }}>⬇ Download Excel</button>
              <input type="month" value={cmpMonth} onChange={e=>setCmpMonth(e.target.value)}
                style={{padding:'5px 10px',fontSize:13,borderRadius:6,border:'1px solid var(--border)',background:'var(--bg1)',color:'var(--text1)'}}/>
              <div style={{fontSize:13,color:'var(--text2)'}}>Total: <strong style={{color:'var(--text1)'}}>{total}</strong> CMP · {filled}/{daysInMonth} days filled · Avg: {filled?(total/filled).toFixed(1):'—'}/day</div>
            </div>
            <div style={card}>
              <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:8,marginBottom:8}}>
                {DNAMES.map(d=><div key={d} style={{textAlign:'center',fontSize:11,fontWeight:700,color:'var(--text2)',padding:'4px 0'}}>{d}</div>)}
              </div>
              <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:8}}>
                {Array.from({length:startDow},(_,i)=><div key={`e${i}`}/>)}
                {days.map(({day,key})=>{
                  const val=cmpData[key];
                  return (
                    <div key={key} style={{border:'1px solid var(--border)',borderRadius:8,padding:'8px 6px',background:val!=null&&val>0?'rgba(16,185,129,0.07)':'var(--bg2)',textAlign:'center'}}>
                      <div style={{fontSize:10,color:'var(--text2)',marginBottom:4}}>{day}</div>
                      <input type="number" min="0" value={val??''} placeholder="—"
                        onChange={e=>{const n=e.target.value===''?undefined:+e.target.value;const nd={...cmpData};if(n===undefined)delete nd[key];else nd[key]=n;saveCmpData(nd);}}
                        style={{width:'100%',padding:'3px 2px',fontSize:14,fontWeight:700,borderRadius:4,border:'1px solid var(--border)',background:'transparent',color:val&&val>0?'var(--green)':'var(--text1)',textAlign:'center'}}/>
                    </div>
                  );
                })}
              </div>
            </div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginTop:12}}>
              {[{label:'Total CMP',value:total,color:'#1d4ed8'},{label:'Days Recorded',value:`${filled}/${daysInMonth}`,color:'#059669'},{label:'Daily Average',value:filled?(total/filled).toFixed(1):'—',color:'#7c3aed'},{label:'Days Remaining',value:daysInMonth-filled,color:'#b45309'}].map(({label,value,color})=>(
                <div key={label} style={{padding:'12px 16px',borderRadius:8,background:'var(--bg1)',border:'1px solid var(--border)'}}>
                  <div style={{fontSize:11,color:'var(--text2)',fontWeight:600,marginBottom:4}}>{label}</div>
                  <div style={{fontSize:18,fontWeight:700,color}}>{value}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}


      {/* ── Tab 11: Salary Sheet ── */}
      {activeTab === 11 && (() => {
        // ── Password lock ──
        const correctPin = salaryConfig.pin || '1234';
        if (!salaryUnlocked) {
          return (
            <div style={{...card,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',minHeight:340,gap:16}}>
              <div style={{fontSize:52}}>🔒</div>
              <div style={{fontWeight:700,fontSize:18,color:'var(--text1)'}}>Salary Sheet</div>
              <div style={{fontSize:13,color:'var(--text2)',marginTop:-8}}>Enter password to access salary data</div>
              <form style={{display:'flex',flexDirection:'column',alignItems:'center',gap:10,width:'100%',maxWidth:260}}
                onSubmit={e=>{
                  e.preventDefault();
                  if(salaryPinInput===correctPin){ setSalaryUnlocked(true); setSalaryPinError(false); setSalaryPinInput(''); }
                  else { setSalaryPinError(true); setSalaryPinInput(''); }
                }}>
                <input autoFocus type="password" placeholder="Enter password"
                  value={salaryPinInput}
                  onChange={e=>{ setSalaryPinInput(e.target.value); setSalaryPinError(false); }}
                  style={{width:'100%',padding:'10px 14px',fontSize:16,borderRadius:8,
                    border:`2px solid ${salaryPinError?'#dc2626':'var(--border)'}`,
                    background:'var(--bg2)',color:'var(--text1)',textAlign:'center',
                    letterSpacing:4,outline:'none',transition:'border-color 0.2s'}}/>
                {salaryPinError && <div style={{fontSize:12,color:'#dc2626',fontWeight:600}}>❌ Incorrect password</div>}
                <button type="submit" className="btn btn-brand" style={{width:'100%',padding:'10px',fontSize:14,fontWeight:600,borderRadius:8}}>
                  Unlock 🔓
                </button>
              </form>
            </div>
          );
        }

        const selMk = selMonth === 'All'
          ? (Array.from(new Set(rows.map(r=>r.MonthKey))).sort().slice(-1)[0] || '')
          : selMonth;
        const mRows = rows.filter(r => r.MonthKey === selMk);
        const allSp = Array.from(new Set(rows.map(r=>r.SalesPerson).filter(Boolean))).sort() as string[];
        const cfg = salaryCfgVals || salaryConfig;
        const mData = salaryMonthData[selMk] || {};

        // ── Manager detection: RUKHSAR KHAN = store manager ──
        const MANAGER_SP = 'RUKHSAR KHAN';
        const isManager = (sp:string) => sp.trim().toUpperCase() === MANAGER_SP;

        // ── WOW Bill calculation (Clothes & Shoes only; not for manager) ──
        // invMap: per invoice → { sp, clothesGsv, articles[] }
        const invMap: Record<string, {sp:string; clothesGsv:number; articles:{name:string;gsv:number;qty:number}[]}> = {};
        for (const r of mRows) {
          if (!invMap[r.InvoiceNumber]) invMap[r.InvoiceNumber] = {sp: r.SalesPerson, clothesGsv: 0, articles:[]};
          if (r.Category === 'Clothes & Shoes') {
            invMap[r.InvoiceNumber].clothesGsv += r.GSV;
            invMap[r.InvoiceNumber].articles.push({name: r.ProductName||r.SubCategory||'Item', gsv: r.GSV, qty: r.Quantity});
          }
        }
        // wowBills: per staff → array of qualifying bill detail objects
        const wowBills: Record<string, {inv:string; clothesGsv:number; tier:5000|10000|20000; bonus:number; articles:{name:string;gsv:number;qty:number}[]}[]> = {};
        for (const [inv, {sp, clothesGsv, articles}] of Object.entries(invMap)) {
          if (isManager(sp)) continue; // manager excluded from WOW
          if (clothesGsv < 5000) continue;
          const tier = clothesGsv >= 20000 ? 20000 : clothesGsv >= 10000 ? 10000 : 5000;
          const bonus = tier === 20000 ? (cfg.wowRates['20000']||200) : tier === 10000 ? (cfg.wowRates['10000']||100) : (cfg.wowRates['5000']||50);
          if (!wowBills[sp]) wowBills[sp] = [];
          wowBills[sp].push({inv, clothesGsv, tier: tier as 5000|10000|20000, bonus, articles});
        }
        const wowCounts: Record<string, {t5:number;t10:number;t20:number}> = {};
        for (const [sp, bills] of Object.entries(wowBills)) {
          wowCounts[sp] = {t5:0,t10:0,t20:0};
          for (const b of bills) {
            if(b.tier===20000) wowCounts[sp].t20++;
            else if(b.tier===10000) wowCounts[sp].t10++;
            else wowCounts[sp].t5++;
          }
        }
        const wowBonus = (sp:string) => {
          if (isManager(sp)) return 0;
          return (wowBills[sp]||[]).reduce((s,b)=>s+b.bonus,0);
        };
        const wowDetail = (sp:string) => {
          if (isManager(sp)) return 'N/A (Manager)';
          const w = wowCounts[sp]||{t5:0,t10:0,t20:0};
          const parts=[];
          if(w.t5) parts.push(`${w.t5}×5k`);
          if(w.t10) parts.push(`${w.t10}×10k`);
          if(w.t20) parts.push(`${w.t20}×20k`);
          return parts.join(' + ')||'—';
        };

        // ── CMP calculation ──
        const cmpCounts: Record<string, {p299:number;p599:number;p999:number}> = {};
        for (const r of mRows) {
          if (![8000000,8000001,8000002].includes(r.ProductID)) continue;
          if (!cmpCounts[r.SalesPerson]) cmpCounts[r.SalesPerson] = {p299:0,p599:0,p999:0};
          if (r.ProductID === 8000000) cmpCounts[r.SalesPerson].p299 += r.Quantity;
          else if (r.ProductID === 8000002) cmpCounts[r.SalesPerson].p599 += r.Quantity;
          else if (r.ProductID === 8000001) cmpCounts[r.SalesPerson].p999 += r.Quantity;
        }
        const cmpBonus = (sp:string) => {
          const cm = cmpCounts[sp]||{p299:0,p599:0,p999:0};
          return cm.p299*(cfg.cmpRates['8000000']||20) + cm.p599*(cfg.cmpRates['8000002']||30) + cm.p999*(cfg.cmpRates['8000001']||50);
        };
        const cmpDetail = (sp:string) => {
          const cm = cmpCounts[sp]||{p299:0,p599:0,p999:0};
          const parts=[];
          if(cm.p299) parts.push(`${cm.p299}×₹299`);
          if(cm.p599) parts.push(`${cm.p599}×₹599`);
          if(cm.p999) parts.push(`${cm.p999}×₹999`);
          return parts.join(' + ')||'—';
        };

        // ── Target incentive ──
        // Store-level totals for manager incentive calculation
        const storeTotalSale = mRows.reduce((s,r)=>s+r.GSV,0);
        const storeTotalTarget = allSp.reduce((s,sp)=>s+(staffTargets[sp]?.target||0),0);
        const storeAchPct = storeTotalTarget ? storeTotalSale/storeTotalTarget*100 : 0;

        const incentiveBySp: Record<string,number> = {};
        for (const sp of allSp) {
          const slabs = [...cfg.incentiveSlabs].sort((a,b)=>b.minPct-a.minPct);
          // Incentive: individual achPct ≥ slab threshold (applies to all staff incl. manager)
          const sale = mRows.filter(r=>r.SalesPerson===sp).reduce((s,r)=>s+r.GSV,0);
          const target = staffTargets[sp]?.target || 0;
          if (!target || !sale) { incentiveBySp[sp]=0; continue; }
          const achPct = sale/target*100;
          const slab = slabs.find(s=>achPct>=s.minPct);
          incentiveBySp[sp] = slab ? Math.round(sale*slab.rate) : 0;
        }

        // ── Per-staff row data ──
        const spData = allSp.map(sp => {
          const spRows = mRows.filter(r=>r.SalesPerson===sp);
          const sale = spRows.reduce((s,r)=>s+r.GSV,0);
          const target = staffTargets[sp]?.target||0;
          const achPct = target?sale/target*100:null;
          const base = salaryBase[sp]||0;
          const incentive = incentiveBySp[sp]||0;
          const wow = wowBonus(sp);
          const cmp = cmpBonus(sp);
          const md = mData[sp]||{advance:0,leaves:0,arrearDays:0};
          const wd = cfg.workingDays||26;
          const isNJ = md.newJoiner||false;
          // Days: use manually-entered value if set, else auto = workingDays - leaves
          const autodays = Math.max(0, wd - (md.leaves||0));
          const daysWorked = (md.daysWorked != null && md.daysWorked > 0) ? md.daysWorked : autodays;
          // Salary calculation (base/30 as universal day rate):
          // NJ (New Joiner): base÷30×days (calendar proration)
          // Regular: base + (daysWorked − wd) × base÷30
          //   → 26 days = full salary; each day below/above adjusts at base÷30
          const denominator = 30;
          let basePay: number;
          if (!base) { basePay = 0; }
          else if (isNJ) { basePay = Math.round((base/30)*daysWorked); }
          else { basePay = Math.max(0, Math.round(base + (daysWorked - wd) * (base/30))); }
          const gross = basePay + incentive + wow + cmp;
          const overtime = md.overtime||0;
          const lateFine = md.lateFine||0;
          const net = gross - (md.advance||0) + overtime - lateFine;
          return {sp,sale,target,achPct,base,incentive,wow,cmp,advance:md.advance||0,leaves:md.leaves||0,daysWorked,autodays,wd,denominator,isNJ,basePay,gross,overtime:md.overtime||0,lateFine:md.lateFine||0,net};
        });

        const inp: React.CSSProperties = {padding:'3px 6px',fontSize:12,borderRadius:4,border:'1px solid var(--border)',background:'var(--bg2)',color:'var(--text1)'};
        const thS: React.CSSProperties = {...th, fontSize:11, padding:'6px 8px'};
        const tdS: React.CSSProperties = {...td, fontSize:12, padding:'5px 8px'};
        const tdRS: React.CSSProperties = {...tdR, fontSize:12, padding:'5px 8px'};

        return (
          <div style={{padding:'0 0 32px'}}>
            {/* Header */}
            <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:16,flexWrap:'wrap'}}>
              <span style={{fontWeight:700,fontSize:15}}>💰 Salary Sheet</span>
              <span style={{fontSize:12,color:'var(--text2)',background:'var(--bg2)',padding:'3px 10px',borderRadius:20,fontWeight:600}}>
                {selMk ? monthLabel(selMk) : 'No data'}
              </span>
              <button onClick={()=>{setSalaryShowConfig(v=>!v);setSalaryCfgVals(salaryConfig);}} className="btn btn-ghost btn-sm" style={{fontSize:11}}>
                {salaryShowConfig?'▲ Hide Config':'⚙️ Config'}
              </button>
              <button onClick={()=>{ setSalaryUnlocked(false); setSalaryPinError(false); }} className="btn btn-ghost btn-sm" style={{fontSize:11,color:'var(--text2)'}} title="Lock salary sheet">🔒 Lock</button>
              <button onClick={()=>setHideBaseSal(v=>!v)} className="btn btn-ghost btn-sm" style={{fontSize:11,color:'var(--text2)'}} title={hideBaseSal?'Show base salaries':'Hide base salaries'}>{hideBaseSal?'👁 Show Base Sal':'🙈 Hide Base Sal'}</button>
              <button onClick={()=>{setSalaryBaseEditing(v=>!v);setSalaryBaseVals({...salaryBase});}} className="btn btn-ghost btn-sm" style={{fontSize:11,marginLeft:4}}>
                {salaryBaseEditing?'✕ Cancel':'✎ Base Salaries'}
              </button>
              <button onClick={()=>{setViewSavedSheets(v=>!v);}} className="btn btn-ghost btn-sm" style={{fontSize:11,marginLeft:rows.length>0?4:'auto',color:'#7c3aed',border:'1px solid #7c3aed'}}>
                📋 Saved Sheets {Object.keys(savedSalarySheets).length>0?`(${Object.keys(savedSalarySheets).length})`:''}</button>
              {rows.length>0 && (<>
                <button className="btn btn-ghost btn-sm" style={{fontSize:11,color:'#1d4ed8',border:'1px solid #1d4ed8'}}
                  onClick={()=>{
                    const snap:SnapRow[]=spData.map(d=>({sp:d.sp,base:d.base||0,target:d.target||0,sale:+d.sale.toFixed(2),achPct:d.achPct!=null?+d.achPct.toFixed(1):null,incentive:d.incentive,wow:d.wow,cmp:d.cmp,daysWorked:d.daysWorked,leaves:d.leaves,advance:d.advance,overtime:d.overtime,lateFine:d.lateFine,basePay:d.basePay,gross:d.gross,net:d.net}));
                    const nd={...savedSalarySheets,[selMk]:{label:monthLabel(selMk),savedAt:new Date().toISOString(),rows:snap}};
                    saveSalarySnapshot(nd);
                    alert(`✅ Salary sheet for ${monthLabel(selMk)} saved!`);
                  }}>
                  💾 Save Sheet
                </button>
                <button className="btn btn-ghost btn-sm" style={{fontSize:11,marginLeft:4,color:'var(--green)',border:'1px solid var(--green)'}}
                  onClick={()=>{
                    const headers=['Staff','Base Sal (Full)','Target','Sale','Ach%','Incentive','WOW Bonus','CMP Bonus','Days Worked','Leaves','Advance','Base Pay (Actual)','Gross','NET'];
                    const dataRows=spData.map(d=>[d.sp,d.base||0,d.target||0,+d.sale.toFixed(2),d.achPct!=null?+d.achPct.toFixed(1):0,d.incentive,d.wow,d.cmp,d.daysWorked,d.leaves,d.advance,d.overtime,d.lateFine,d.basePay,d.gross,d.net]);
                    const totalRow=['Store Total',spData.reduce((s,d)=>s+d.base,0),'',+spData.reduce((s,d)=>s+d.sale,0).toFixed(2),'',spData.reduce((s,d)=>s+d.incentive,0),spData.reduce((s,d)=>s+d.wow,0),spData.reduce((s,d)=>s+d.cmp,0),'',spData.reduce((s,d)=>s+d.leaves,0),spData.reduce((s,d)=>s+d.advance,0),spData.reduce((s,d)=>s+d.overtime,0),spData.reduce((s,d)=>s+d.lateFine,0),spData.reduce((s,d)=>s+d.basePay,0),spData.reduce((s,d)=>s+d.gross,0),spData.reduce((s,d)=>s+d.net,0)];
                    const ws=XLSX.utils.aoa_to_sheet([[`Salary Sheet — ${monthLabel(selMk)}`],[],headers,...dataRows,[],totalRow]);
                    ws['!cols']=[18,13,13,14,8,12,12,10,10,8,12,13,12,12].map(w=>({wch:w}));
                    const wb=XLSX.utils.book_new();
                    XLSX.utils.book_append_sheet(wb,ws,(monthLabel(selMk)||'Sheet1').replace(/[:\/?*[\]]/g,'').substring(0,31));
                    XLSX.writeFile(wb,`SalarySheet_${selMk}.xlsx`);
                  }}>
                  ⬇ Download Excel
                </button>
              </>)}
            </div>

            {/* Saved Sheets Panel */}
            {viewSavedSheets && (
              <div style={{background:'var(--bg2)',border:'1px solid #7c3aed44',borderRadius:10,padding:16,marginBottom:16}}>
                <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:12}}>
                  <span style={{fontWeight:700,fontSize:14,color:'#7c3aed'}}>📋 Saved Salary Sheets</span>
                  {viewSavedMk && <button className="btn btn-ghost btn-sm" style={{fontSize:11}} onClick={()=>setViewSavedMk(null)}>← All Months</button>}
                </div>
                {Object.keys(savedSalarySheets).length===0 ? (
                  <div style={{color:'var(--text2)',fontSize:13}}>No saved sheets yet. Click "💾 Save Sheet" after computing a month's salary.</div>
                ) : !viewSavedMk ? (
                  <div style={{display:'flex',flexWrap:'wrap',gap:10}}>
                    {Object.entries(savedSalarySheets).sort((a,b)=>b[0].localeCompare(a[0])).map(([mk,snap])=>(
                      <div key={mk} style={{background:'var(--bg1)',border:'1px solid var(--border)',borderRadius:8,padding:'10px 14px',cursor:'pointer',minWidth:160}}
                        onClick={()=>setViewSavedMk(mk)}>
                        <div style={{fontWeight:700,fontSize:14,color:'var(--text1)'}}>{snap.label}</div>
                        <div style={{fontSize:11,color:'var(--text2)',marginTop:2}}>{snap.rows.length} staff · saved {new Date(snap.savedAt).toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'2-digit'})}</div>
                        <div style={{fontSize:12,color:'var(--green)',fontWeight:600,marginTop:4}}>NET: ₹{snap.rows.reduce((s,r)=>s+r.net,0).toLocaleString('en-IN')}</div>
                        <button className="btn btn-ghost btn-sm" style={{fontSize:10,color:'var(--red)',marginTop:6,padding:'2px 8px'}}
                          onClick={e=>{e.stopPropagation();if(!confirm(`Delete saved sheet for ${snap.label}?`))return;const nd={...savedSalarySheets};delete nd[mk];saveSalarySnapshot(nd);}}>
                          🗑 Delete
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (() => {
                  const snap = savedSalarySheets[viewSavedMk];
                  if(!snap) return null;
                  const fR = (n:number) => '₹'+Math.round(n).toLocaleString('en-IN');
                  return (
                    <div>
                      <div style={{fontSize:12,color:'var(--text2)',marginBottom:10}}>Saved on {new Date(snap.savedAt).toLocaleString('en-IN',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})}</div>
                      <div className="tbl-wrap">
                        <table>
                          <thead>
                            <tr>{['Staff','Base','Target','Sale','Ach%','Incentive','WOW','CMP','Days','Leaves','Advance','Overtime','Late Fine','Gross','NET'].map(h=>(
                              <th key={h} style={h==='Staff'?thS:{...thS,textAlign:'right'}}>{h}</th>
                            ))}</tr>
                          </thead>
                          <tbody>
                            {snap.rows.map(d=>(
                              <tr key={d.sp}>
                                <td style={{...tdS,fontWeight:600}}>{d.sp}</td>
                                <td style={tdRS}>{hideBaseSal?<span style={{color:'var(--text2)',letterSpacing:2}}>*****</span>:d.base?fR(d.base):'—'}</td>
                                <td style={tdRS}>{d.target?d.target.toLocaleString('en-IN'):'—'}</td>
                                <td style={tdRS}>{fR(d.sale)}</td>
                                <td style={{...tdRS,color:d.achPct==null?'var(--text2)':d.achPct>=100?'var(--green)':d.achPct>=80?'#f59e0b':'var(--red)',fontWeight:600}}>{d.achPct!=null?`${d.achPct}%`:'—'}</td>
                                <td style={{...tdRS,color:d.incentive>0?'var(--green)':'var(--text2)'}}>{d.incentive>0?fR(d.incentive):'—'}</td>
                                <td style={{...tdRS,color:d.wow>0?'var(--green)':'var(--text2)'}}>{d.wow>0?fR(d.wow):'—'}</td>
                                <td style={{...tdRS,color:d.cmp>0?'var(--green)':'var(--text2)'}}>{d.cmp>0?fR(d.cmp):'—'}</td>
                                <td style={tdRS}>{d.daysWorked}</td>
                                <td style={tdRS}>{d.leaves||'—'}</td>
                                <td style={tdRS}>{d.advance?fR(d.advance):'—'}</td>
                                <td style={{...tdRS,color:'var(--green)'}}>{d.overtime?fR(d.overtime):'—'}</td>
                                <td style={{...tdRS,color:'var(--red)'}}>{d.lateFine?fR(d.lateFine):'—'}</td>
                                <td style={{...tdRS,fontWeight:600}}>{fR(d.gross)}</td>
                                <td style={{...tdRS,fontWeight:700,fontSize:13,color:d.net>0?'var(--green)':'var(--red)',background:'rgba(29,78,216,0.05)'}}>{d.base?fR(d.net):'—'}</td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr style={{background:'var(--bg2)',fontWeight:700}}>
                              <td style={tdS}>Store Total</td>
                              <td style={tdRS}>{hideBaseSal?<span style={{color:'var(--text2)',letterSpacing:2}}>*****</span>:fR(snap.rows.reduce((s,d)=>s+d.base,0))}</td>
                              <td style={tdRS}></td>
                              <td style={tdRS}>{fR(snap.rows.reduce((s,d)=>s+d.sale,0))}</td>
                              <td style={tdRS}></td>
                              <td style={tdRS}>{fR(snap.rows.reduce((s,d)=>s+d.incentive,0))}</td>
                              <td style={tdRS}>{fR(snap.rows.reduce((s,d)=>s+d.wow,0))}</td>
                              <td style={tdRS}>{fR(snap.rows.reduce((s,d)=>s+d.cmp,0))}</td>
                              <td style={tdRS}></td>
                              <td style={tdRS}>{snap.rows.reduce((s,d)=>s+d.leaves,0)}</td>
                              <td style={tdRS}>{snap.rows.some(d=>d.advance)?fR(snap.rows.reduce((s,d)=>s+d.advance,0)):'—'}</td>
                              <td style={{...tdRS,color:'var(--green)'}}>{snap.rows.some(d=>d.overtime)?fR(snap.rows.reduce((s,d)=>s+d.overtime,0)):'—'}</td>
                              <td style={{...tdRS,color:'var(--red)'}}>{snap.rows.some(d=>d.lateFine)?fR(snap.rows.reduce((s,d)=>s+d.lateFine,0)):'—'}</td>
                              <td style={tdRS}>{fR(snap.rows.reduce((s,d)=>s+d.gross,0))}</td>
                              <td style={{...tdRS,background:'rgba(29,78,216,0.08)'}}>{fR(snap.rows.reduce((s,d)=>s+d.net,0))}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Config panel */}
            {salaryShowConfig && salaryCfgVals && (
              <div style={{background:'var(--bg2)',border:'1px solid var(--border)',borderRadius:10,padding:16,marginBottom:16}}>
                <div style={{display:'flex',gap:32,flexWrap:'wrap',alignItems:'flex-start'}}>
                  {/* Working days */}
                  <div>
                    <div style={{fontSize:11,fontWeight:700,color:'var(--text2)',marginBottom:6}}>WORKING DAYS THIS MONTH</div>
                    <input type="number" style={{...inp,width:70}} value={salaryCfgVals.workingDays}
                      onChange={e=>setSalaryCfgVals(v=>v?{...v,workingDays:+e.target.value}:v)}/>
                  </div>
                  {/* WOW rates */}
                  <div>
                    <div style={{fontSize:11,fontWeight:700,color:'var(--text2)',marginBottom:6}}>WOW BILL BONUS (₹)</div>
                    {(['5000','10000','20000'] as const).map(k=>(
                      <div key={k} style={{display:'flex',alignItems:'center',gap:6,marginBottom:4}}>
                        <span style={{fontSize:11,width:60}}>≥₹{(+k).toLocaleString('en-IN')}</span>
                        <input type="number" style={{...inp,width:60}} value={salaryCfgVals.wowRates[k]||''}
                          onChange={e=>setSalaryCfgVals(v=>v?{...v,wowRates:{...v.wowRates,[k]:+e.target.value}}:v)}/>
                      </div>
                    ))}
                  </div>
                  {/* CMP rates */}
                  <div>
                    <div style={{fontSize:11,fontWeight:700,color:'var(--text2)',marginBottom:6}}>CMP BONUS (₹ per unit)</div>
                    {[['8000000','₹299 (3M)'],['8000002','₹599 (6M)'],['8000001','₹999 (12M)']] .map(([k,label])=>(
                      <div key={k} style={{display:'flex',alignItems:'center',gap:6,marginBottom:4}}>
                        <span style={{fontSize:11,width:80}}>{label}</span>
                        <input type="number" style={{...inp,width:60}} value={salaryCfgVals.cmpRates[k]||''}
                          onChange={e=>setSalaryCfgVals(v=>v?{...v,cmpRates:{...v.cmpRates,[k]:+e.target.value}}:v)}/>
                      </div>
                    ))}
                  </div>
                  {/* Incentive slabs */}
                  <div>
                    <div style={{fontSize:11,fontWeight:700,color:'var(--text2)',marginBottom:6}}>TARGET INCENTIVE SLABS</div>
                    {salaryCfgVals.incentiveSlabs.map((s,i)=>(
                      <div key={i} style={{display:'flex',alignItems:'center',gap:6,marginBottom:4}}>
                        <span style={{fontSize:11,width:50}}>≥{s.minPct}%</span>
                        <input type="number" step="0.001" style={{...inp,width:70}} value={(s.rate*100).toFixed(3)}
                          onChange={e=>setSalaryCfgVals(v=>{ if(!v) return v; const sl=[...v.incentiveSlabs]; sl[i]={...sl[i],rate:+e.target.value/100}; return {...v,incentiveSlabs:sl}; })}/>
                        <span style={{fontSize:11,color:'var(--text2)'}}>% of sale</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div style={{marginTop:12,display:'flex',gap:8}}>
                  <div style={{borderLeft:'1px solid var(--border)',paddingLeft:16}}>
                    <div style={{fontSize:11,fontWeight:700,color:'var(--text2)',marginBottom:6}}>CHANGE PASSWORD</div>
                    <input type="password" placeholder="New password" style={{...inp,width:130}}
                      value={salaryCfgVals?.pin||''}
                      onChange={e=>setSalaryCfgVals(v=>v?{...v,pin:e.target.value}:v)}/>
                  </div>
                  <button className="btn btn-brand btn-sm" onClick={()=>{ if(salaryCfgVals){saveSalaryConfig(salaryCfgVals);setSalaryShowConfig(false);setSalaryCfgVals(null);} }}>Save Config</button>
                  <button className="btn btn-ghost btn-sm" onClick={()=>{setSalaryShowConfig(false);setSalaryCfgVals(null);}}>Cancel</button>
                </div>
              </div>
            )}

            {/* Base salary editor */}
            {salaryBaseEditing && (
              <div style={{background:'var(--bg2)',border:'1px solid var(--border)',borderRadius:10,padding:16,marginBottom:16}}>
                <div style={{fontSize:11,fontWeight:700,color:'var(--text2)',marginBottom:10}}>BASE SALARY PER STAFF (saves permanently)</div>
                <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
                  {allSp.map(sp=>(
                    <div key={sp} style={{display:'flex',flexDirection:'column',gap:4}}>
                      <span style={{fontSize:11,fontWeight:600}}>{sp}</span>
                      <input type="number" style={{...inp,width:90}} placeholder="Base salary"
                        value={salaryBaseVals[sp]||''}
                        onChange={e=>setSalaryBaseVals(v=>({...v,[sp]:+e.target.value}))}/>
                    </div>
                  ))}
                </div>
                <div style={{marginTop:12,display:'flex',gap:8}}>
                  <button className="btn btn-brand btn-sm" onClick={()=>{ saveSalaryBase(salaryBaseVals); setSalaryBaseEditing(false); }}>Save Base Salaries</button>
                  <button className="btn btn-ghost btn-sm" onClick={()=>setSalaryBaseEditing(false)}>Cancel</button>
                </div>
              </div>
            )}

            {!rows.length ? (
              <div style={{padding:32,textAlign:'center',color:'var(--text2)',fontSize:13}}>
                Upload Article Sale Report CSV to generate salary sheet.
                {Object.keys(savedSalarySheets).length>0 && <div style={{marginTop:12}}><span style={{color:'var(--text2)'}}>Or view </span><button className="btn btn-ghost btn-sm" style={{color:'#7c3aed',border:'1px solid #7c3aed',fontSize:12}} onClick={()=>setViewSavedSheets(true)}>📋 {Object.keys(savedSalarySheets).length} Saved Sheet{Object.keys(savedSalarySheets).length>1?'s':''}</button></div>}
              </div>
            ) : (
              <div className="tbl-wrap">
                <table>
                  <thead>
                    <tr>
                      {['Staff','Base Sal','Target','Sale','Ach%','Incentive','WOW','CMP','Days','Leaves','Advance','Overtime','Late Fine','Gross','NET'].map(h=>(
                        <th key={h} style={h==='Staff'?thS:{...thS,textAlign:'right'}}>{h}</th>
                      ))}
                    </tr>
                    <tr style={{fontSize:10,color:'var(--text2)'}}>
                      <td style={tdS}></td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>✎ once</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>Staff Wise</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>CSV</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>auto</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>auto</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>C&S only</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>auto</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>✎ override</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>✎ monthly</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>✎ monthly</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>✎ add</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>✎ deduct</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)'}}>auto</td>
                      <td style={{...tdRS,fontSize:10,color:'var(--text2)',fontWeight:700}}>auto</td>
                    </tr>
                  </thead>
                  <tbody>
                    {spData.map(d=>(
                      <tr key={d.sp}>
                        <td style={{...tdS,fontWeight:600}}>{d.sp}</td>
                        <td style={tdRS}>{hideBaseSal ? <span style={{color:'var(--text2)',letterSpacing:2}}>*****</span> : d.base ? fmtRs(d.base) : <span style={{color:'var(--text2)'}}>—</span>}</td>
                        <td style={{...tdRS,padding:'2px 4px'}}>
                          <input type="number" min={0} style={{...inp,width:84,textAlign:'right',padding:'2px 6px',fontSize:11}}
                            value={staffTargets[d.sp]?.target || ''}
                            placeholder="—"
                            onChange={e=>{
                              const val=Math.round(+e.target.value)||0;
                              const updated={...staffTargets,[d.sp]:{...(staffTargets[d.sp]||{lySale:0}),target:val}};
                              setStaffTargets(updated);saveStaffTargets(updated);
                            }}/>
                        </td>
                        <td style={tdRS}>{fmtRs(d.sale)}</td>
                        <td style={{...tdRS,color:d.achPct==null?'var(--text2)':d.achPct>=100?'var(--green)':d.achPct>=80?'#f59e0b':'var(--red)',fontWeight:600}}>
                          {d.achPct!=null?`${d.achPct.toFixed(1)}%`:'—'}
                        </td>
                        <td style={{...tdRS,color:d.incentive>0?'var(--green)':'var(--text2)'}}>
                          {d.incentive>0?fmtRs(d.incentive):'—'}
                        </td>
                        <td style={{...tdRS,cursor:d.wow&&!isManager(d.sp)?'pointer':'default'}}
                          onClick={()=>{ if(d.wow&&!isManager(d.sp)) setWowDrillSp(d.sp); }}
                          title={isManager(d.sp)?'WOW Bill not applicable for manager':wowDetail(d.sp)}>
                          {isManager(d.sp)
                            ? <span style={{color:'var(--text2)',fontSize:10}}>N/A</span>
                            : d.wow
                              ? <span style={{color:'var(--green)',textDecoration:'underline dotted',fontWeight:600}}>{fmtRs(d.wow)} 🔍</span>
                              : <span style={{color:'var(--text2)'}}>—</span>
                          }
                        </td>
                        <td style={tdRS} title={cmpDetail(d.sp)}>{d.cmp?fmtRs(d.cmp):<span style={{color:'var(--text2)'}}>—</span>}</td>
                        {/* Days Worked — editable; default = workingDays - leaves */}
                        <td style={tdRS}>
                          <div style={{display:'flex',alignItems:'center',gap:3,justifyContent:'flex-end'}}>
                            <input type="number" style={{...inp,width:50,textAlign:'right'}} min={0}
                              value={mData[d.sp]?.daysWorked ?? d.autodays}
                              title={d.isNJ ? `New Joiner: ${d.daysWorked}/30 days. BasePay = Base × ${d.daysWorked}/30` : `Full month = ${d.wd} days. Extra leaves taken: ${d.leaves}. Auto days: ${d.autodays}. Edit to add arrear days.`}
                              onChange={e=>{
                                const val = +e.target.value;
                                const nd={...salaryMonthData,[selMk]:{...mData,[d.sp]:{...(mData[d.sp]||{advance:0,leaves:0,arrearDays:0}),daysWorked:val}}};
                                saveSalaryMonthData(nd);
                              }}/>
                            {d.daysWorked > d.wd && !d.isNJ && <span style={{fontSize:9,color:'#7c3aed'}}>+arr</span>}
                            <label title="New Joiner — uses Base÷30×days formula" style={{display:'flex',alignItems:'center',gap:1,cursor:'pointer',fontSize:9,color:d.isNJ?'#d97706':'var(--text2)',fontWeight:d.isNJ?700:400}}>
                              <input type="checkbox" checked={d.isNJ||false} style={{width:11,height:11,cursor:'pointer',accentColor:'#d97706'}}
                                onChange={e=>{
                                  const nd={...salaryMonthData,[selMk]:{...mData,[d.sp]:{...(mData[d.sp]||{advance:0,leaves:0,arrearDays:0}),newJoiner:e.target.checked}}};
                                  saveSalaryMonthData(nd);
                                }}/>
                              NJ
                            </label>
                          </div>
                        </td>
                        {/* Leaves */}
                        <td style={tdRS}>
                          <input type="number" style={{...inp,width:50,textAlign:'right'}} min={0}
                            value={mData[d.sp]?.leaves||''}
                            placeholder="0"
                            onChange={e=>{
                              const md2=mData[d.sp]||{advance:0,leaves:0,arrearDays:0};
                              // If days wasn't manually set, clear it so it re-auto-computes
                              const nd={...salaryMonthData,[selMk]:{...mData,[d.sp]:{...md2,leaves:+e.target.value,daysWorked:undefined}}};
                              saveSalaryMonthData(nd);
                            }}/>
                        </td>
                        {/* Advance */}
                        <td style={tdRS}>
                          <input type="number" style={{...inp,width:70,textAlign:'right'}} min={0}
                            value={mData[d.sp]?.advance||''}
                            placeholder="0"
                            onChange={e=>{
                              const nd={...salaryMonthData,[selMk]:{...mData,[d.sp]:{...(mData[d.sp]||{advance:0,leaves:0,arrearDays:0}),advance:+e.target.value}}};
                              saveSalaryMonthData(nd);
                            }}/>
                        </td>
                        {/* Overtime */}
                        <td style={tdRS}>
                          <input type="number" style={{...inp,width:70,textAlign:'right'}} min={0}
                            value={mData[d.sp]?.overtime||''}
                            placeholder="0"
                            onChange={e=>{
                              const nd={...salaryMonthData,[selMk]:{...mData,[d.sp]:{...(mData[d.sp]||{advance:0,leaves:0,arrearDays:0}),overtime:+e.target.value}}};
                              saveSalaryMonthData(nd);
                            }}/>
                        </td>
                        {/* Late Fine */}
                        <td style={tdRS}>
                          <input type="number" style={{...inp,width:70,textAlign:'right'}} min={0}
                            value={mData[d.sp]?.lateFine||''}
                            placeholder="0"
                            onChange={e=>{
                              const nd={...salaryMonthData,[selMk]:{...mData,[d.sp]:{...(mData[d.sp]||{advance:0,leaves:0,arrearDays:0}),lateFine:+e.target.value}}};
                              saveSalaryMonthData(nd);
                            }}/>
                        </td>
                        <td style={{...tdRS,fontWeight:600}} title={d.isNJ ? `New Joiner: Base Pay = ${fmtRs(d.base)}÷30×${d.daysWorked} = ${fmtRs(d.basePay)}` : `Base Pay = ${fmtRs(d.base)}÷${d.wd}×${d.daysWorked} = ${fmtRs(d.basePay)}`}>{fmtRs(d.gross)}</td>
                        <td style={{...tdRS,fontWeight:700,fontSize:13,color:d.net>0?'var(--green)':'var(--red)',background:'rgba(29,78,216,0.05)'}}>
                          {d.base?fmtRs(d.net):<span style={{color:'var(--text2)',fontWeight:400,fontSize:11}}>Set base salary</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr style={{background:'var(--bg2)',fontWeight:700}}>
                      <td style={tdS}>Store Total</td>
                      <td style={tdRS}>{hideBaseSal ? <span style={{color:'var(--text2)',letterSpacing:2}}>*****</span> : spData.some(d=>d.base)?fmtRs(spData.reduce((s,d)=>s+d.base,0)):'—'}</td>
                      <td style={tdRS}></td>
                      <td style={tdRS}>{fmtRs(spData.reduce((s,d)=>s+d.sale,0))}</td>
                      <td style={tdRS}></td>
                      <td style={tdRS}>{fmtRs(spData.reduce((s,d)=>s+d.incentive,0))}</td>
                      <td style={tdRS}>{fmtRs(spData.reduce((s,d)=>s+d.wow,0))}</td>
                      <td style={tdRS}>{fmtRs(spData.reduce((s,d)=>s+d.cmp,0))}</td>
                      <td style={tdRS}></td>
                      <td style={tdRS}>{spData.reduce((s,d)=>s+d.leaves,0)}</td>
                      <td style={tdRS}>{spData.some(d=>d.advance)?fmtRs(spData.reduce((s,d)=>s+d.advance,0)):'—'}</td>
                      <td style={{...tdRS,color:'var(--green)'}}>{spData.some(d=>d.overtime)?fmtRs(spData.reduce((s,d)=>s+d.overtime,0)):'—'}</td>
                      <td style={{...tdRS,color:'var(--red)'}}>{spData.some(d=>d.lateFine)?fmtRs(spData.reduce((s,d)=>s+d.lateFine,0)):'—'}</td>
                      <td style={tdRS}>{fmtRs(spData.reduce((s,d)=>s+d.gross,0))}</td>
                      <td style={{...tdRS,background:'rgba(29,78,216,0.08)'}}>{fmtRs(spData.reduce((s,d)=>s+d.net,0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {/* WOW Bill Drill-down Modal */}
            {wowDrillSp && wowBills[wowDrillSp] && (
              <div style={{position:'fixed',top:0,left:0,right:0,bottom:0,background:'rgba(0,0,0,0.55)',zIndex:999,display:'flex',alignItems:'center',justifyContent:'center'}}
                onClick={()=>setWowDrillSp(null)}>
                <div style={{background:'var(--bg1)',border:'1px solid var(--border)',borderRadius:14,padding:24,maxWidth:700,width:'95%',maxHeight:'80vh',overflowY:'auto',boxShadow:'0 20px 60px rgba(0,0,0,0.4)'}}
                  onClick={e=>e.stopPropagation()}>
                  <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16}}>
                    <div>
                      <span style={{fontWeight:700,fontSize:15}}>🏆 WOW Bills — {wowDrillSp}</span>
                      <span style={{fontSize:12,color:'var(--text2)',marginLeft:10}}>{monthLabel(selMk)}</span>
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={()=>setWowDrillSp(null)}>✕ Close</button>
                  </div>
                  <div style={{fontSize:11,color:'var(--text2)',marginBottom:12}}>
                    Only <strong>Clothes &amp; Shoes</strong> category items count toward WOW bill value.
                    Each bill lands in one highest tier.
                  </div>
                  {wowBills[wowDrillSp].map((bill,bi)=>(
                    <div key={bi} style={{border:'1px solid var(--border)',borderRadius:8,padding:12,marginBottom:10,background:'var(--bg2)'}}>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
                        <div>
                          <span style={{fontWeight:700,fontSize:13}}>Bill #{bill.inv}</span>
                          <span style={{marginLeft:12,fontSize:11,background:bill.tier===20000?'#1d4ed8':bill.tier===10000?'#7c3aed':'#0891b2',color:'#fff',padding:'2px 8px',borderRadius:12,fontWeight:600}}>
                            {bill.tier===20000?'₹20,000+':bill.tier===10000?'₹10,000+':'₹5,000+'} tier
                          </span>
                        </div>
                        <div style={{textAlign:'right'}}>
                          <div style={{fontSize:11,color:'var(--text2)'}}>C&S Total</div>
                          <div style={{fontWeight:700,fontSize:14}}>{fmtRs(bill.clothesGsv)}</div>
                        </div>
                        <div style={{textAlign:'right'}}>
                          <div style={{fontSize:11,color:'var(--text2)'}}>Bonus Earned</div>
                          <div style={{fontWeight:700,fontSize:14,color:'var(--green)'}}>+{fmtRs(bill.bonus)}</div>
                        </div>
                      </div>
                      <table style={{width:'100%',fontSize:12,borderCollapse:'collapse'}}>
                        <thead>
                          <tr style={{borderBottom:'1px solid var(--border)'}}>
                            <th style={{textAlign:'left',padding:'4px 6px',color:'var(--text2)',fontWeight:600,fontSize:11}}>Article / Product</th>
                            <th style={{textAlign:'right',padding:'4px 6px',color:'var(--text2)',fontWeight:600,fontSize:11}}>Qty</th>
                            <th style={{textAlign:'right',padding:'4px 6px',color:'var(--text2)',fontWeight:600,fontSize:11}}>GSV</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bill.articles.map((a,ai)=>(
                            <tr key={ai} style={{borderBottom:'1px solid var(--border)'}}>
                              <td style={{padding:'4px 6px'}}>{a.name}</td>
                              <td style={{padding:'4px 6px',textAlign:'right'}}>{a.qty}</td>
                              <td style={{padding:'4px 6px',textAlign:'right',fontWeight:600}}>{fmtRs(a.gsv)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                  <div style={{marginTop:12,padding:'10px 14px',background:'rgba(29,78,216,0.08)',borderRadius:8,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                    <span style={{fontWeight:700,fontSize:13}}>Total WOW Bonus for {wowDrillSp}</span>
                    <span style={{fontWeight:700,fontSize:16,color:'var(--green)'}}>{fmtRs(wowBills[wowDrillSp].reduce((s,b)=>s+b.bonus,0))}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Incentive reference */}
            <div style={{marginTop:12,display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}}>
              <span style={{fontSize:11,color:'var(--text2)',fontWeight:600}}>Incentive slabs:</span>
              {salaryConfig.incentiveSlabs.map(s=>(
                <span key={s.minPct} style={{fontSize:11,background:'var(--bg2)',padding:'2px 8px',borderRadius:12,border:'1px solid var(--border)'}}>
                  ≥{s.minPct}% → {(s.rate*100).toFixed(1)}% of sale
                </span>
              ))}
            </div>
          </div>
        );
      })()}

    </div>
  );
}
