import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';

type Cube = { category: string; sub: string; mk: string; qty: number; gsv: number };
type MonthInfo = { monthKey: string; firstDate: string; lastDate: string; qty: number; gsv: number };
type ImportLog = { fromDate: string; toDate: string; lines: number; importedBy: string; importedAt: string };
type SizeRow = { size: string; qty: number; pid: string; fcId: string };
type Art = { name: string; brand: string; category: string; sub: string; years: Record<string, { qty: number; gsv: number }>; sizes: SizeRow[]; qty: number; stock: number };
type PlanRow = { category: string; sub: string; base: number; baseGsv: number; stock: number; skus: number };
type PlanArt = { name: string; brand: string; category: string; sub: string; qty: number; sizes: SizeRow[]; stock: number };
type Plan = { empty?: boolean; target: string; baseKey: string; factor: number; growthNote: string; rows: PlanRow[]; articles: PlanArt[]; latest: string };

const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const mlabel = (mk: string) => (mk ? `${MN[+mk.slice(5) - 1]} ${mk.slice(0, 4)}` : '');
const n0 = (n: number) => Math.round(n).toLocaleString('en-IN');
const rs = (n: number) => (n >= 1e5 ? `₹${(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${(n / 1e3).toFixed(1)}k` : `₹${Math.round(n)}`);
const card = { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 10, padding: 16, marginBottom: 14 } as const;
const sel = { padding: '8px 10px', fontSize: 13, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)' } as const;
const th = { textAlign: 'left', padding: '8px 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--text2)', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' } as const;
const td = { padding: '7px 10px', fontSize: 13, borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const;
const num = { ...td, textAlign: 'right' } as const;
const numh = { ...th, textAlign: 'right' } as const;

const idCell = { ...td, fontFamily: 'var(--mono)', fontSize: 12, lineHeight: 1.7 } as const;
const lines = (rows: SizeRow[], f: (r: SizeRow) => string) => rows.slice(0, 6).map((r, i) => <div key={i}>{f(r) || '–'}</div>);
function csvDownload(name: string, head: string[], body: (string | number)[][]) {
  const t = [head, ...body].map(l => l.map(x => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/csv' })); a.download = name; a.click();
}

const TABS = ['🗓️ Season map', '🏆 Top articles', '📦 Stocking plan', '📂 Data'];

export default function Trends() {
  const [tab, setTab] = useState(0);
  const [months, setMonths] = useState<MonthInfo[]>([]);
  const [imports, setImports] = useState<ImportLog[]>([]);
  const [cube, setCube] = useState<Cube[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [o, c] = await Promise.all([api.get('/trends/overview'), api.get('/trends/cube')]);
      setMonths(o.data.data.months); setImports(o.data.data.imports); setCube(c.data.data.rows);
      setErr('');
    } catch (e: any) { setErr(e.response?.data?.error || e.message); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const hasData = months.length > 0;
  return (
    <div>
      <div className="page-header">
        <div>
          <div className="page-title">Sales Trends</div>
          <div className="page-sub">Which categories and articles sell in which month — and what to stock for the next one.</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 14, flexWrap: 'wrap' }}>
        {TABS.map((t, i) => <button key={i} onClick={() => setTab(i)} className={`btn btn-sm ${tab === i ? 'btn-brand' : 'btn-ghost'}`}>{t}</button>)}
      </div>
      {err && <div className="error-box" style={{ marginBottom: 12 }}>{err}</div>}
      {loading ? <div className="loading">Loading…</div> : (
        <>
          {!hasData && tab !== 3 && (
            <div style={{ ...card, textAlign: 'center', padding: 40, color: 'var(--text2)' }}>
              <div style={{ fontSize: 40 }}>📈</div>
              <div style={{ fontWeight: 700, margin: '8px 0 4px', color: 'var(--text1)' }}>No sales history saved yet</div>
              <div style={{ fontSize: 13, marginBottom: 12 }}>Upload last year's and this year's Article Sales Report once. They are kept here, and reports you open in Retail Matrix are added automatically.</div>
              <button className="btn btn-brand" onClick={() => setTab(3)}>Go to Data</button>
            </div>
          )}
          {tab === 0 && hasData && <SeasonMap cube={cube} />}
          {tab === 1 && hasData && <TopArticles cube={cube} />}
          {tab === 2 && hasData && <StockPlan months={months} />}
          {tab === 3 && <DataTab months={months} imports={imports} onDone={load} />}
        </>
      )}
    </div>
  );
}

/* ───────────── Season map ───────────── */
function SeasonMap({ cube }: { cube: Cube[] }) {
  const [metric, setMetric] = useState<'qty' | 'gsv'>('qty');
  const [year, setYear] = useState('');
  const [cat, setCat] = useState('');
  const years = useMemo(() => [...new Set(cube.map(c => c.mk.slice(0, 4)))].sort(), [cube]);
  useEffect(() => { if (!year && years.length) setYear(years[years.length - 1]); }, [years, year]);

  const grid = useMemo(() => {
    const m = new Map<string, number[]>(); const has = new Map<string, boolean[]>();
    for (const r of cube) {
      if (year !== 'all' && r.mk.slice(0, 4) !== year) continue;
      if (cat && r.category !== cat) continue;
      const name = cat ? r.sub || '(none)' : r.category;
      const mi = +r.mk.slice(5) - 1;
      if (!m.has(name)) { m.set(name, Array(12).fill(0)); has.set(name, Array(12).fill(false)); }
      m.get(name)![mi] += r[metric]; has.get(name)![mi] = true;
    }
    return [...m.entries()].map(([name, v]) => ({ name, v, has: has.get(name)!, total: v.reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total);
  }, [cube, metric, year, cat]);

  const cats = useMemo(() => [...new Set(cube.map(c => c.category))].sort(), [cube]);
  const fmt = (x: number) => (metric === 'gsv' ? rs(x) : n0(x));

  return (
    <div style={card}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <select style={sel} value={year} onChange={e => setYear(e.target.value)}>
          {years.map(y => <option key={y} value={y}>{y}</option>)}
          <option value="all">All years added</option>
        </select>
        <select style={sel} value={metric} onChange={e => setMetric(e.target.value as any)}>
          <option value="qty">Pieces sold</option><option value="gsv">Sales ₹</option>
        </select>
        <select style={sel} value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">All categories</option>
          {cats.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        {cat && <button className="btn btn-ghost btn-sm" onClick={() => setCat('')}>← all categories</button>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 8 }}>
        {cat ? `Sub-categories of ${cat}.` : 'Tap a category to see its sub-categories.'} Darker means a stronger month for that row; the Peak column names the best months. A dash means no report for that month.
      </div>
      <div className="tbl-wrap">
        <table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr>
            <th style={th}>{cat ? 'Sub-category' : 'Category'}</th>
            {MN.map(m => <th key={m} style={{ ...th, textAlign: 'center' }}>{m}</th>)}
            <th style={numh}>Total</th><th style={th}>Peak</th>
          </tr></thead>
          <tbody>
            {grid.map(r => {
              const max = Math.max(...r.v, 1);
              const peak = r.v.map((x, i) => ({ x, i })).filter(p => p.x > 0).sort((a, b) => b.x - a.x).slice(0, 2).map(p => MN[p.i]).join(', ');
              return (
                <tr key={r.name} style={{ cursor: cat ? 'default' : 'pointer' }} onClick={() => !cat && setCat(r.name)}>
                  <td style={{ ...td, fontWeight: 600 }}>{r.name}</td>
                  {r.v.map((x, i) => (
                    <td key={i} style={{ ...td, textAlign: 'center', padding: '7px 6px', background: r.has[i] && x > 0 ? `color-mix(in srgb, var(--brand) ${Math.round((x / max) * 85)}%, transparent)` : 'transparent', color: r.has[i] ? (x / max > 0.6 ? '#fff' : 'var(--text1)') : 'var(--text2)', fontWeight: x === max ? 700 : 400 }}>
                      {r.has[i] ? fmt(x) : '–'}
                    </td>
                  ))}
                  <td style={{ ...num, fontWeight: 700 }}>{fmt(r.total)}</td>
                  <td style={{ ...td, color: 'var(--text2)' }}>{peak}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ───────────── Top articles ───────────── */
function TopArticles({ cube }: { cube: Cube[] }) {
  const [month, setMonth] = useState(((new Date().getMonth() + 1) % 12) + 1);
  const [cat, setCat] = useState('');
  const [sub, setSub] = useState('');
  const [data, setData] = useState<{ years: string[]; items: Art[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const cats = useMemo(() => [...new Set(cube.map(c => c.category))].sort(), [cube]);
  const subs = useMemo(() => [...new Set(cube.filter(c => c.category === cat).map(c => c.sub))].filter(Boolean).sort(), [cube, cat]);

  useEffect(() => {
    setBusy(true);
    api.get('/trends/articles', { params: { month, category: cat || undefined, sub: sub || undefined, limit: 80 } })
      .then(r => setData(r.data.data)).finally(() => setBusy(false));
  }, [month, cat, sub]);

  return (
    <div style={card}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <select style={sel} value={month} onChange={e => setMonth(+e.target.value)}>{MN.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
        <select style={sel} value={cat} onChange={e => { setCat(e.target.value); setSub(''); }}><option value="">All categories</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}</select>
        {cat && <select style={sel} value={sub} onChange={e => setSub(e.target.value)}><option value="">All sub-categories</option>{subs.map(s => <option key={s} value={s}>{s}</option>)}</select>}
        {busy && <span style={{ fontSize: 12, color: 'var(--text2)' }}>Loading…</span>}
        {data && data.items.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => csvDownload(`top-articles-${MN[month - 1]}.csv`, ['Article', 'Brand', 'Category', 'Sub-category', 'Size', 'Product ID', 'FC ID', 'Pieces sold', 'In stock now (all sizes)'], data.items.flatMap(a => (a.sizes.length ? a.sizes : [{ size: '', qty: a.qty, pid: '', fcId: '' }]).map(r => [a.name, a.brand, a.category, a.sub, r.size, r.pid, r.fcId, Math.round(r.qty), a.stock])))}>⬇ Download CSV</button>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text2)', marginBottom: 8 }}>Best sellers in {MN[month - 1]}, every year side by side. Red stock means you hold none of it today.</div>
      {data && data.items.length === 0 && <div style={{ padding: 20, color: 'var(--text2)' }}>No sales saved for {MN[month - 1]}.</div>}
      {data && data.items.length > 0 && (
        <div className="tbl-wrap"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead><tr>
            <th style={th}>#</th><th style={th}>Article</th><th style={th}>Sub-category</th>
            {data.years.map(y => <th key={y} style={numh}>{y} pcs</th>)}
            <th style={th}>Size sold</th><th style={th}>Product ID</th><th style={th}>FC ID</th><th style={numh}>In stock now</th>
          </tr></thead>
          <tbody>{data.items.map((a, i) => {
            return (
              <tr key={a.name + i}>
                <td style={{ ...td, color: 'var(--text2)' }}>{i + 1}</td>
                <td style={{ ...td, whiteSpace: 'normal', minWidth: 220, fontWeight: 600 }}>{a.name}{a.brand && <div style={{ fontSize: 11, color: 'var(--text2)', fontWeight: 400 }}>{a.brand}</div>}</td>
                <td style={{ ...td, color: 'var(--text2)' }}>{a.sub}</td>
                {data.years.map(y => <td key={y} style={num}>{a.years[y] ? n0(a.years[y].qty) : '–'}</td>)}
                <td style={{ ...td, color: 'var(--text2)', lineHeight: 1.7 }}>{lines(a.sizes, r => `${r.size || 'No size'} ×${Math.round(r.qty)}`)}</td>
                <td style={idCell}>{lines(a.sizes, r => r.pid)}</td>
                <td style={idCell}>{lines(a.sizes, r => r.fcId)}</td>
                <td style={{ ...num, fontWeight: 700, color: a.stock === 0 ? 'var(--red)' : 'var(--text1)' }}>{n0(a.stock)}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
    </div>
  );
}

/* ───────────── Stocking plan ───────────── */
function StockPlan({ months }: { months: MonthInfo[] }) {
  const latest = months[months.length - 1]?.monthKey || '';
  const defaultTarget = useMemo(() => {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }, []);
  const targets = useMemo(() => {
    const out: string[] = []; const d = new Date(); d.setDate(1);
    for (let i = 0; i < 8; i++) { out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() + 1); }
    return out;
  }, []);
  const [target, setTarget] = useState(defaultTarget);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [growth, setGrowth] = useState<number>(0); // percent change vs last year
  const [cover, setCover] = useState(1);
  const [cat, setCat] = useState('');
  const [onlyBuy, setOnlyBuy] = useState(true);
  const [busy, setBusy] = useState(false);
  const growthTouched = useRef(false);

  useEffect(() => {
    setBusy(true);
    api.get('/trends/plan', { params: { month: target } }).then(r => {
      const p: Plan = r.data.data; setPlan(p);
      if (!growthTouched.current) setGrowth(Math.round((p.factor - 1) * 100));
    }).finally(() => setBusy(false));
  }, [target]);

  const f = 1 + growth / 100;
  const rows = useMemo(() => {
    if (!plan || plan.empty) return [];
    return plan.rows.filter(r => !cat || r.category === cat).map(r => {
      const forecast = r.base * f;
      const buy = Math.max(0, Math.ceil(forecast * cover - r.stock));
      const coverM = forecast > 0 ? r.stock / forecast : r.stock > 0 ? Infinity : 0;
      const status = buy > 0 ? 'buy' : forecast > 0 && coverM > 3 ? 'over' : forecast === 0 && r.stock > 0 ? 'nosale' : 'ok';
      return { ...r, forecast, buy, coverM, status };
    }).filter(r => r.base > 0 || r.stock > 0).sort((a, b) => b.buy - a.buy || b.forecast - a.forecast);
  }, [plan, f, cover, cat]);
  const shown = onlyBuy ? rows.filter(r => r.status === 'buy') : rows;
  const arts = useMemo(() => (plan?.articles || []).filter(a => !cat || a.category === cat).map(a => ({ ...a, buy: Math.max(0, Math.ceil(a.qty * f * cover - a.stock)) })).filter(a => a.buy > 0).slice(0, 60), [plan, f, cover, cat]);
  const cats = useMemo(() => [...new Set((plan?.rows || []).map(r => r.category))].sort(), [plan]);

  const download = () => {
    const lines = [['Category', 'Sub-category', `Sold ${mlabel(plan?.baseKey || '')}`, 'Forecast', 'Stock now', 'Suggested buy'],
      ...rows.map(r => [r.category, r.sub, r.base, Math.round(r.forecast), r.stock, r.buy])]
      .map(l => l.map(x => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines], { type: 'text/csv' })); a.download = `stocking-plan-${target}.csv`; a.click();
  };

  if (!plan) return <div className="loading">Loading…</div>;
  if (plan.empty) return <div style={card}>No sales saved yet.</div>;
  const totalBuy = rows.reduce((s, r) => s + r.buy, 0);

  return (
    <>
      <div style={card}>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ fontSize: 12, color: 'var(--text2)' }}>Plan stock for<br />
            <select style={sel} value={target} onChange={e => setTarget(e.target.value)}>{targets.map(t => <option key={t} value={t}>{mlabel(t)}</option>)}</select></label>
          <label style={{ fontSize: 12, color: 'var(--text2)' }}>Compared with last year, sales will be<br />
            <span><input type="number" style={{ ...sel, width: 80 }} value={growth} onChange={e => { growthTouched.current = true; setGrowth(+e.target.value || 0); }} /> %</span></label>
          <label style={{ fontSize: 12, color: 'var(--text2)' }}>Keep stock to cover<br />
            <select style={sel} value={cover} onChange={e => setCover(+e.target.value)}><option value={1}>1 month</option><option value={1.5}>1.5 months</option><option value={2}>2 months</option></select></label>
          <label style={{ fontSize: 12, color: 'var(--text2)' }}>Category<br />
            <select style={sel} value={cat} onChange={e => setCat(e.target.value)}><option value="">All</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
          <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={onlyBuy} onChange={e => setOnlyBuy(e.target.checked)} /> Only show what to buy</label>
          <button className="btn btn-ghost btn-sm" onClick={download}>⬇ Download CSV</button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 10, lineHeight: 1.5 }}>
          {plan.baseKey ? <>Demand for {mlabel(target)} is based on what you sold in <b>{mlabel(plan.baseKey)}</b>. </> : <b style={{ color: 'var(--red)' }}>There is no sales history for this month of the year yet, so nothing can be forecast. </b>}
          {plan.growthNote} You can change the % above.
          {plan.baseKey && plan.baseKey.slice(0, 4) === String(Number(target.slice(0, 4)) - 1) ? '' : plan.baseKey ? ' (Last year\'s month is not saved, so an older year is used.)' : ''}
        </div>
      </div>

      {plan.baseKey && (
        <div className="stat-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
          <div className="stat-card"><div className="stat-label">Sold in {mlabel(plan.baseKey)}</div><div className="stat-val">{n0(plan.rows.reduce((s, r) => s + r.base, 0))}</div></div>
          <div className="stat-card"><div className="stat-label">Expected {mlabel(target)}</div><div className="stat-val">{n0(plan.rows.reduce((s, r) => s + r.base, 0) * f)}</div></div>
          <div className="stat-card"><div className="stat-label">Stock on hand</div><div className="stat-val">{n0(plan.rows.reduce((s, r) => s + r.stock, 0))}</div></div>
          <div className="stat-card"><div className="stat-label">Suggested to buy</div><div className="stat-val" style={{ color: 'var(--brand)' }}>{n0(totalBuy)}</div></div>
        </div>
      )}

      <div style={card}>
        <div className="card-title">What to stock, by sub-category {busy && <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--text2)' }}>updating…</span>}</div>
        {shown.length === 0 ? <div style={{ color: 'var(--text2)', padding: 12 }}>Nothing to buy for this selection.</div> : (
          <div className="tbl-wrap"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={th}>Category</th><th style={th}>Sub-category</th><th style={numh}>Sold {plan.baseKey ? MN[+plan.baseKey.slice(5) - 1] : ''}</th><th style={numh}>Expected</th><th style={numh}>Stock now</th><th style={numh}>Cover (months)</th><th style={numh}>Buy</th><th style={th}></th></tr></thead>
            <tbody>{shown.map(r => (
              <tr key={r.category + r.sub}>
                <td style={{ ...td, color: 'var(--text2)' }}>{r.category}</td>
                <td style={{ ...td, fontWeight: 600 }}>{r.sub}</td>
                <td style={num}>{n0(r.base)}</td><td style={num}>{n0(r.forecast)}</td><td style={num}>{n0(r.stock)}</td>
                <td style={num}>{r.coverM === Infinity ? '∞' : r.coverM.toFixed(1)}</td>
                <td style={{ ...num, fontWeight: 700, color: r.buy > 0 ? 'var(--brand)' : 'var(--text2)' }}>{r.buy > 0 ? n0(r.buy) : '–'}</td>
                <td style={td}>{r.status === 'buy' ? <span className="chip chip-red">Buy</span> : r.status === 'over' ? <span className="chip chip-amber">Plenty</span> : r.status === 'nosale' ? <span className="chip chip-gray">No sale then</span> : <span className="chip chip-green">OK</span>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {arts.length > 0 && (
        <div style={card}>
          <div className="card-title" style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><span>Best sellers of {mlabel(plan.baseKey)} that need stock</span>
            <button className="btn btn-ghost btn-sm" onClick={() => csvDownload(`restock-${target}.csv`, ['Article', 'Brand', 'Category', 'Sub-category', 'Size', 'Product ID', 'FC ID', 'Sold then', 'In stock now (all sizes)', 'Buy about (article)'], arts.flatMap(a => (a.sizes.length ? a.sizes : [{ size: '', qty: a.qty, pid: '', fcId: '' }]).map(r => [a.name, a.brand, a.category, a.sub, r.size, r.pid, r.fcId, Math.round(r.qty), a.stock, a.buy])))}>⬇ Download CSV</button></div>
          <div className="tbl-wrap"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={th}>Article</th><th style={th}>Sub-category</th><th style={numh}>Sold then</th><th style={th}>Size sold</th><th style={th}>Product ID</th><th style={th}>FC ID</th><th style={numh}>In stock</th><th style={numh}>Buy about</th></tr></thead>
            <tbody>{arts.map((a, i) => (
              <tr key={a.name + i}>
                <td style={{ ...td, whiteSpace: 'normal', minWidth: 220, fontWeight: 600 }}>{a.name}{a.brand && <div style={{ fontSize: 11, color: 'var(--text2)', fontWeight: 400 }}>{a.brand}</div>}</td>
                <td style={{ ...td, color: 'var(--text2)' }}>{a.sub}</td>
                <td style={num}>{n0(a.qty)}</td>
                <td style={{ ...td, color: 'var(--text2)', lineHeight: 1.7 }}>{lines(a.sizes, r => `${r.size || 'No size'} ×${Math.round(r.qty)}`)}</td>
                <td style={idCell}>{lines(a.sizes, r => r.pid)}</td>
                <td style={idCell}>{lines(a.sizes, r => r.fcId)}</td>
                <td style={{ ...num, color: a.stock === 0 ? 'var(--red)' : 'var(--text1)', fontWeight: 700 }}>{n0(a.stock)}</td>
                <td style={{ ...num, fontWeight: 700, color: 'var(--brand)' }}>{n0(a.buy)}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 8 }}>New season designs will not appear here, since they did not exist last year. Use the sub-category table for those.</div>
        </div>
      )}
      <div style={{ fontSize: 12, color: 'var(--text2)' }}>Latest month saved: {mlabel(latest)}. Stock on hand comes from your current catalog, so upload the latest stock CSV before planning.</div>
    </>
  );
}

/* ───────────── Data ───────────── */
function DataTab({ months, imports, onDone }: { months: MonthInfo[]; imports: ImportLog[]; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msgs, setMsgs] = useState<{ ok: boolean; text: string }[]>([]);

  const send = (file: File, force: boolean) => {
    const form = new FormData(); form.append('file', file); if (force) form.append('force', '1');
    return api.post('/sales/import', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  };
  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []); e.target.value = '';
    if (!files.length) return;
    setBusy(true); const out: { ok: boolean; text: string }[] = [];
    for (const file of files) {
      try {
        let r;
        try { r = await send(file, false); }
        catch (ex: any) {
          if (ex.response?.data?.code === 'FEWER_LINES' && window.confirm(`${file.name}\n\n${ex.response.data.error}\n\nReplace the saved dates with this file anyway?`)) r = await send(file, true);
          else throw ex;
        }
        const d = r.data.data;
        out.push({ ok: true, text: `${file.name}: saved ${n0(d.lines)} sale lines from ${d.from} to ${d.to}.` });
      } catch (ex: any) { out.push({ ok: false, text: `${file.name}: ${ex.response?.data?.error || ex.message}` }); }
    }
    setMsgs(out); setBusy(false); onDone();
  };

  return (
    <>
      <div style={card}>
        <div className="card-title">Add sales reports</div>
        <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12, lineHeight: 1.5 }}>
          Upload the Article Sale Report (CSV) for any period: last year, this year, one month or a full year. You can pick several files at once.
          This is the same sales history the Dashboard uses, so a report added anywhere shows up here. Dates already saved are replaced, never doubled, and a shorter or filtered file asks before replacing a fuller one.
          Customer names and numbers are never saved.
        </div>
        <label style={{ cursor: busy ? 'wait' : 'pointer' }}>
          <input type="file" accept=".csv" multiple style={{ display: 'none' }} onChange={onFiles} disabled={busy} />
          <span className="btn btn-brand">{busy ? '⟳ Saving…' : '📂 Choose report(s)'}</span>
        </label>
        {msgs.map((m, i) => <div key={i} style={{ marginTop: 10, fontSize: 13, color: m.ok ? 'var(--green)' : 'var(--red)' }}>{m.ok ? '✓' : '✗'} {m.text}</div>)}
      </div>

      <div style={card}>
        <div className="card-title">Months saved ({months.length})</div>
        {months.length === 0 ? <div style={{ color: 'var(--text2)' }}>Nothing yet.</div> : (
          <div className="tbl-wrap"><table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <thead><tr><th style={th}>Month</th><th style={th}>Days covered</th><th style={numh}>Pieces</th><th style={numh}>Sales</th></tr></thead>
            <tbody>{[...months].reverse().map(m => (
              <tr key={m.monthKey}><td style={{ ...td, fontWeight: 600 }}>{mlabel(m.monthKey)}</td><td style={{ ...td, color: 'var(--text2)' }}>{+m.firstDate.slice(8)}–{+m.lastDate.slice(8)}</td>
                <td style={num}>{n0(m.qty)}</td><td style={num}>{rs(m.gsv)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {imports.length > 0 && (
        <div style={card}>
          <div className="card-title">Recent uploads</div>
          {imports.map((i, k) => (
            <div key={k} style={{ fontSize: 12, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
              {i.fromDate} to {i.toDate} · {n0(i.lines)} lines · {i.importedBy} · {i.importedAt}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
