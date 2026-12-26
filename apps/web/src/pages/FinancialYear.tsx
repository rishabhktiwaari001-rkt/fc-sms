import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Manual, addDays, daysInMonth, dsrKey, monthAdd, monthName, pct, rangeName, rs, rsAxis, rsShort, yearBack } from '../lib/sales';

interface MonthRow { m: string; gsv: number; qty: number; bills: number; first: string; last: string }
interface YearData { months: MonthRow[]; days: Record<string, number>; typed: Record<string, number> }
interface Row {
  m: string; up?: MonthRow; sales: number | null; typed: boolean;
  ly: number | null; lyTyped: boolean; lyUploaded: boolean; now: number | null; // now = this year's sales on the dates being compared
  growth: number | null; note: string;
}

const fyStart = (ym: string) => +ym.slice(0, 4) - (+ym.slice(5, 7) < 4 ? 1 : 0); // April to March
const fyName = (y: number) => `${y}–${String(y + 1).slice(2)}`;
const pad = (n: number) => String(n).padStart(2, '0');
const shortMonth = (ym: string) => monthName(ym).slice(0, 3);
const rowMonth = (ym: string) => `${shortMonth(ym)} ${ym.slice(0, 4)}`;

// Every comparison uses the same dates in both years, so a running month is never set against a full one.
function buildRow(m: string, d: YearData, manual: Manual): Row {
  const prev = monthAdd(m, -12), up = d.months.find(x => x.m === m), lyUp = d.months.find(x => x.m === prev);
  const len = daysInMonth(m), typed = !up && d.typed[m] > 0, sales = up ? up.gsv : typed ? d.typed[m] : null;
  const row: Row = { m, up, sales, typed, ly: null, lyTyped: false, lyUploaded: !!lyUp, now: null, growth: null, note: '' };
  const set = (now: number, ly: number, note = '') => { row.now = now; row.ly = ly; row.note = note; row.growth = ly > 0 ? (now / ly - 1) * 100 : null; };
  const sum = (from: string, to: string) => { let t = 0; for (let x = from; x <= to; x = addDays(x, 1)) t += d.days[x] ?? 0; return t; };
  // A shop can be closed on the first or last day, so a gap of up to 3 days still counts as a full month
  const spanOf = (r: MonthRow) => [+r.first.slice(8) > 4 ? +r.first.slice(8) : 1, +r.last.slice(8) < daysInMonth(r.m) - 3 ? +r.last.slice(8) : daysInMonth(r.m)];
  const [a, b] = up ? spanOf(up) : [1, len], whole = a === 1 && b === len;

  let dsrNow = 0, dsrLy = 0, dsrDays = 0;
  for (let i = 1; i <= len; i++) { const x = `${m}-${pad(i)}`, v = Number(manual[dsrKey(x)]?.lySale) || 0; if (v > 0) { dsrDays++; dsrLy += v; dsrNow += d.days[x] ?? 0; } }

  if (lyUp) {
    const [c, e] = spanOf(lyUp), from = Math.max(a, c), to = Math.min(b, e, daysInMonth(prev));
    if (sales === null || !up) { if (c === 1 && e === daysInMonth(prev) && sales !== null) set(sales, lyUp.gsv); else row.ly = lyUp.gsv; }
    else if (from <= to) {
      const full = from === 1 && to >= Math.min(len, daysInMonth(prev));
      if (full) set(up.gsv, lyUp.gsv); else set(sum(`${m}-${pad(from)}`, `${m}-${pad(to)}`), sum(`${prev}-${pad(from)}`, `${prev}-${pad(to)}`), rangeName(`${m}-${pad(from)}`, `${m}-${pad(to)}`));
    }
  } else if (d.typed[prev] > 0 && (whole || !up || !dsrDays)) {
    row.lyTyped = true;
    if (sales !== null && whole) set(sales, d.typed[prev]); else { row.ly = d.typed[prev]; if (up && !whole) row.note = 'full month'; }
  } else if (dsrDays) {
    if (up) { // compare only the days that have both figures
      let now = 0, ly = 0, n = 0;
      for (let i = a; i <= b; i++) { const x = `${m}-${pad(i)}`, v = Number(manual[dsrKey(x)]?.lySale) || 0; if (v > 0) { n++; ly += v; now += d.days[x] ?? 0; } }
      if (n) set(now, ly, n >= len - 3 ? '' : `${n} matched days`);
    } else if (dsrDays >= len - 3) { if (sales !== null) set(sales, dsrLy); else row.ly = dsrLy; }
  }
  return row;
}

export default function FinancialYear({ manual, targets, canManage, openMonth }: { manual: Manual; targets: Record<string, number>; canManage: boolean; openMonth: (m: string) => void }) {
  const [data, setData] = useState<YearData | null>(null);
  const [error, setError] = useState('');
  const [fy, setFy] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ m: string; now: string; ly: string } | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    let off = false;
    api.get('/sales/year').then(r => { if (!off) setData(r.data.data); }).catch(() => { if (!off) setError('The financial year could not be loaded. Refresh the page to try again.'); });
    return () => { off = true; };
  }, []);

  const years = useMemo(() => {
    const now = new Date(), s = new Set<number>([fyStart(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`)]);
    data?.months.forEach(x => s.add(fyStart(x.m)));
    Object.keys(data?.typed ?? {}).forEach(m => s.add(fyStart(m)));
    return [...s].sort((a, b) => b - a);
  }, [data]);
  const latest = data?.months.length ? fyStart(data.months[data.months.length - 1].m) : years[0];
  const year = fy ?? latest;
  const rows = useMemo(() => (data ? Array.from({ length: 12 }, (_, i) => buildRow(monthAdd(`${year}-04`, i), data, manual)) : []), [data, manual, year]);
  if (error) return <div className="error-box" role="alert">{error}</div>;
  if (!data) return <div className="loading">Loading the financial year…</div>;

  const withSales = rows.filter(r => r.sales !== null), compared = rows.filter(r => r.growth !== null), uploaded = rows.filter(r => r.up);
  const sales = withSales.reduce((t, r) => t + r.sales!, 0), now = compared.reduce((t, r) => t + r.now!, 0), ly = compared.reduce((t, r) => t + r.ly!, 0);
  const growth = ly > 0 ? (now / ly - 1) * 100 : null;
  const upN = compared.filter(r => r.growth! >= 0).length, downN = compared.length - upN;
  const partial = compared.length < withSales.length || compared.some(r => r.note);
  const best = withSales.reduce<Row | null>((b, r) => (!b || r.sales! > b.sales! ? r : b), null);
  const aimed = withSales.filter(r => Number(targets[r.m]) > 0), aim = aimed.reduce((t, r) => t + Number(targets[r.m]), 0), aimSales = aimed.reduce((t, r) => t + r.sales!, 0);
  const bills = uploaded.reduce((t, r) => t + r.up!.bills, 0), qty = uploaded.reduce((t, r) => t + r.up!.qty, 0), upSales = uploaded.reduce((t, r) => t + r.up!.gsv, 0);

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return;
    const r = rows.find(x => x.m === edit.m)!, months: Record<string, number> = {};
    if (!r.up) months[edit.m] = Number(edit.now) || 0;
    if (!r.lyUploaded) months[monthAdd(edit.m, -12)] = Number(edit.ly) || 0;
    try { const typed = (await api.put('/sales/month', { months })).data.data; setData(d => ({ ...d!, typed })); setEdit(null); setMsg(''); }
    catch (x: any) { setMsg(x?.response?.data?.error || 'That month could not be saved. Try again.'); }
  };
  const dash = <span className="sd-mute">–</span>;
  return (
    <div className="sd-body">
      <div className="sd-filters nomargin">
        <select aria-label="Financial year" value={year} onChange={e => { setFy(+e.target.value); setEdit(null); }}>{years.map(y => <option key={y} value={y}>Financial year {fyName(y)}</option>)}</select>
        <span className="sd-tip">April to March, compared with {fyName(year - 1)}</span>
      </div>

      <div className="sd-kpis year">
        <div className="sd-kpi"><span className="l">Sales in {fyName(year)}</span><span className="v">{withSales.length ? rsShort(sales) : '–'}</span><span className="n">{withSales.length} of 12 months</span></div>
        <div className="sd-kpi plan"><span className="l">{growth === null ? 'Growth over last year' : growth >= 0 ? 'Growth over last year' : 'Decline from last year'}</span>
          <span className={`v ${growth === null ? '' : growth >= 0 ? 'up' : 'down'}`}>{growth === null ? 'No data yet' : `${growth >= 0 ? '▲' : '▼'} ${pct(Math.abs(growth))}`}</span>
          <span className="n">{growth === null ? `Needs ${fyName(year - 1)} sales` : `${rsShort(Math.abs(now - ly))} ${now >= ly ? 'more' : 'less'} than ${rsShort(ly)}`}</span></div>
        <div className="sd-kpi"><span className="l">Months up and down</span><span className="v">{compared.length ? <><span className="up">{upN} up</span>, <span className="down">{downN} down</span></> : '–'}</span><span className="n">{compared.length} {compared.length === 1 ? 'month' : 'months'} compared</span></div>
        <div className="sd-kpi"><span className="l">Best month</span><span className="v">{best ? shortMonth(best.m) : '–'}</span><span className="n">{best ? rsShort(best.sales!) : 'No sales saved yet'}</span></div>
        <div className="sd-kpi"><span className="l">Target achieved</span><span className="v">{aim ? pct((aimSales / aim) * 100) : 'Not set'}</span><span className="n">{aim ? `${rsShort(aim)} over ${aimed.length} ${aimed.length === 1 ? 'month' : 'months'}` : 'Set targets in the Monthly tab'}</span></div>
      </div>

      <YearChart rows={rows} year={year} open={openMonth} />

      <section className="sd-card">
        <div className="sd-cardhead"><h2>Month by month</h2></div>
        <div className="sd-table">
          <table className="sd-year">
            <thead><tr><th>Month</th><th className="r">Sales</th><th className="r">Last year</th><th className="r">Growth</th><th className="r">Difference</th><th className="r">Bills</th><th className="r">AVPT</th><th className="r">AUPT</th><th className="r">Target</th><th className="r">Ach.</th>{canManage && <th />}</tr></thead>
            <tbody>
              {rows.map(r => {
                const t = Number(targets[r.m]) || 0;
                return (
                  <React.Fragment key={r.m}>
                    <tr>
                      <td>{r.up ? <button className="sd-link" title="Open this month" onClick={() => openMonth(r.m)}>{rowMonth(r.m)}</button> : rowMonth(r.m)}</td>
                      <td className="r">{r.sales === null ? dash : <b>{rs(r.sales)}</b>}{r.typed && <small>typed</small>}</td>
                      <td className="r">{r.ly === null ? dash : rs(r.ly)}{(r.note || r.lyTyped) && <small>{r.note || 'typed'}</small>}</td>
                      <td className="r">{r.growth === null ? dash : <span className={r.growth >= 0 ? 'up' : 'down'}>{r.growth >= 0 ? '▲' : '▼'} {pct(Math.abs(r.growth))}</span>}</td>
                      <td className="r">{r.growth === null ? dash : <span className={r.growth >= 0 ? 'up' : 'down'}>{r.now! >= r.ly! ? '+' : ''}{rs(r.now! - r.ly!)}</span>}</td>
                      <td className="r">{r.up ? r.up.bills.toLocaleString('en-IN') : dash}</td><td className="r">{r.up?.bills ? rs(r.up.gsv / r.up.bills) : dash}</td><td className="r">{r.up?.bills ? (r.up.qty / r.up.bills).toFixed(2) : dash}</td>
                      <td className="r">{t ? rs(t) : dash}</td><td className="r">{t && r.sales !== null ? `${Math.round((r.sales / t) * 100)}%` : dash}</td>
                      {canManage && <td className="r">{!(r.up && r.lyUploaded) && <button className="sd-link" aria-label={`Type sales for ${monthName(r.m)}`} onClick={() => { setMsg(''); setEdit(edit?.m === r.m ? null : { m: r.m, now: data.typed[r.m] ? String(data.typed[r.m]) : '', ly: data.typed[monthAdd(r.m, -12)] ? String(data.typed[monthAdd(r.m, -12)]) : '' }); }}>Type total</button>}</td>}
                    </tr>
                    {edit?.m === r.m && <tr className="ed"><td colSpan={11}><form onSubmit={save}>
                      {!r.up && <label>{monthName(r.m)} sales (₹)<input type="number" min="0" inputMode="numeric" autoFocus value={edit.now} onChange={e => setEdit({ ...edit, now: e.target.value })} /></label>}
                      {!r.lyUploaded && <label>{monthName(monthAdd(r.m, -12))} sales (₹)<input type="number" min="0" inputMode="numeric" autoFocus={!!r.up} value={edit.ly} onChange={e => setEdit({ ...edit, ly: e.target.value })} /></label>}
                      <button className="sd-btn solid">Save</button><button type="button" className="sd-link" onClick={() => setEdit(null)}>Cancel</button>
                      {msg && <span className="sd-msg bad" role="alert">{msg}</span>}
                    </form></td></tr>}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot><tr><td>Total</td><td className="r">{withSales.length ? rs(sales) : '–'}</td><td className="r">{ly ? rs(ly) : '–'}{ly > 0 && partial && <small>same dates only</small>}</td>
              <td className="r">{growth === null ? '–' : <span className={growth >= 0 ? 'up' : 'down'}>{growth >= 0 ? '▲' : '▼'} {pct(Math.abs(growth))}</span>}</td><td className="r">{growth === null ? '–' : <span className={growth >= 0 ? 'up' : 'down'}>{now >= ly ? '+' : ''}{rs(now - ly)}</span>}</td>
              <td className="r">{bills ? bills.toLocaleString('en-IN') : '–'}</td><td className="r">{bills ? rs(upSales / bills) : '–'}</td><td className="r">{bills ? (qty / bills).toFixed(2) : '–'}</td><td className="r">{aim ? rs(aim) : '–'}</td><td className="r">{aim ? `${Math.round((aimSales / aim) * 100)}%` : '–'}</td>{canManage && <td />}</tr></tfoot>
          </table>
        </div>
        <p className="sd-foot">Growth always compares the same dates in both years. Last year comes from an uploaded report, a typed total, or the last-year figures in your DSR.{canManage ? ' Upload several sale reports at once to fill many months.' : ''}</p>
      </section>
    </div>
  );
}

function YearChart({ rows, year, open }: { rows: Row[]; year: number; open: (m: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(e => setW(Math.max(260, e[0].contentRect.width)));
    ro.observe(box.current); return () => ro.disconnect();
  }, []);
  const H = 270, L = 46, R = 4, T = 26, B = 24;
  const top = Math.max(1, ...rows.map(r => Math.max(r.sales ?? 0, r.ly ?? 0))), raw = top / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= raw)!;
  const hi = Math.ceil(top / step) * step, y = (v: number) => T + (1 - Math.max(0, v) / hi) * (H - T - B), slot = (w - L - R) / 12, bw = Math.min(30, Math.max(5, slot * 0.34));
  const bar = (x: number, v: number) => { const y1 = y(v), y0 = y(0), h = y0 - y1; if (h < 0.5) return ''; const r = Math.min(4, bw / 2, h); return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + r}V${y0}Z`; };
  const grid: number[] = []; for (let g = 0; g <= hi + step / 2; g += step) grid.push(g);
  const h = hover !== null ? rows[hover] : null;
  return (
    <section className="sd-card">
      <div className="sd-cardhead"><h2>Sales by month</h2><div className="sd-legend"><span><i className="old" />{fyName(year - 1)}</span><span><i className="bar" />{fyName(year)}</span></div></div>
      {rows.some(r => r.note && r.now !== null) && <p className="sd-foot tight">The pale part of a bar is sales on dates that have no last-year figure to compare.</p>}
      <div className="sd-plot" ref={box} onPointerLeave={() => setHover(null)}>
        <svg width={w} height={H} role="group" aria-label={`Sales by month, ${fyName(year)} against ${fyName(year - 1)}`}>
          {grid.map(g => <g key={g}><line x1={L} x2={w - R} y1={y(g)} y2={y(g)} className={g ? 'grid' : 'base'} /><text x={L - 7} y={y(g) + 4} textAnchor="end">{rsAxis(g)}</text></g>)}
          {rows.map((r, i) => {
            const c = L + slot * i + slot / 2, can = !!r.up;
            return (
              <g key={r.m} className={`col${hover === i ? ' hot' : ''}`} tabIndex={0} role={can ? 'button' : 'img'} onClick={can ? () => open(r.m) : undefined}
                onKeyDown={can ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r.m); } } : undefined}
                aria-label={`${monthName(r.m)}: ${r.sales === null ? 'no sales saved' : rs(r.sales)}${r.growth !== null ? `, ${r.growth >= 0 ? 'up' : 'down'} ${pct(Math.abs(r.growth))}` : ''}`}
                onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
                <rect x={L + slot * i} y={T} width={slot} height={H - T} fill="transparent" />
                {r.ly !== null && <path d={bar(c - bw - 1, r.ly)} className="oldmark" />}
                {r.sales !== null && r.note && r.now !== null && <path d={bar(c + 1, r.sales)} className="mark rest" />}
                {r.sales !== null && <path d={bar(c + 1, r.note && r.now !== null ? r.now : r.sales)} className="mark" />}
                {r.growth !== null && slot > 44 && <text x={c} y={y(Math.max(r.sales ?? 0, r.ly ?? 0)) - 7} textAnchor="middle" className={r.growth >= 0 ? 'gup' : 'gdown'}>{r.growth >= 0 ? '▲' : '▼'}{Math.abs(r.growth).toFixed(0)}%</text>}
                <text x={c} y={H - 6} textAnchor="middle">{slot < 26 ? shortMonth(r.m)[0] : shortMonth(r.m)}</text>
              </g>
            );
          })}
        </svg>
        {h && hover !== null && (
          <div className="sd-tipbox" style={{ left: Math.min(w - 176, Math.max(0, L + slot * hover + slot / 2 - 88)), top: 0 }}>
            <b>{h.sales === null ? 'Not saved yet' : rs(h.sales)}</b><span>{monthName(h.m)}</span>
            {h.ly !== null && <span>Last year{h.note ? ` (${h.note})` : ''}: {rs(h.ly)}</span>}
            {h.growth !== null && <span>{h.growth >= 0 ? 'Growth' : 'Decline'} of {pct(Math.abs(h.growth))}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
