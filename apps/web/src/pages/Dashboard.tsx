import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useFetch } from '../hooks/useFetch';
import { useAuth } from '../hooks/useAuth';
import {
  Line, RawLine, MetricKey, Agg, toLine, isSale, aggregate, groupBy, addDays, daysBetween, daysInMonth, monthAdd, weekStart,
  dayShort, dayLong, monthName, rangeName, rs, rsShort, rsAxis, pct, Manual, dsrKey, yearBack,
} from '../lib/sales';
import FinancialYear from './FinancialYear';
import './dashboard.css';

interface Meta { minDate: string | null; maxDate: string | null; lines: number; months: string[]; last: { importedAt: string; importedBy: string } | null; targets: Record<string, number>; canManage: boolean }
interface DashStats { totalLoads: number; openLoads: number; catalogItems: number; openAudits: number; openSRs: number; totalMembers: number }
type Filters = { day?: string; cat?: string; sub?: string; staff?: string; brand?: string };
type Grain = 'day' | 'week' | 'month';
type View = 'products' | 'brands' | 'sizes' | 'below' | 'returns';

type Shown = Exclude<MetricKey, 'margin'>;
const METRICS: Record<Shown, { label: string; hint: string; fmt: (n: number) => string; axis: (n: number) => string; cost?: boolean }> = {
  gsv: { label: 'Sales', hint: 'What customers paid, with GST', fmt: rsShort, axis: rsAxis },
  mrp: { label: 'MRP value', hint: 'The same items at full MRP', fmt: rsShort, axis: rsAxis },
  nsv: { label: 'Net sales', hint: 'Sales without GST', fmt: rsShort, axis: rsAxis },
  ctc: { label: 'CTC of items sold', hint: 'What these items cost you, without GST', fmt: rsShort, axis: rsAxis, cost: true },
  bills: { label: 'Bills', hint: 'Number of invoices', fmt: n => Math.round(n).toLocaleString('en-IN'), axis: n => String(+n.toFixed(1)) },
  avg: { label: 'Average bill', hint: 'Sales per invoice', fmt: rs, axis: rsAxis },
  items: { label: 'Items per bill', hint: 'Quantity per invoice, bags included', fmt: n => n.toFixed(2), axis: n => String(+n.toFixed(1)) },
};
const ORDER: Shown[] = ['gsv', 'mrp', 'nsv', 'ctc', 'bills', 'avg', 'items'];

const matches = (l: Line, f: Filters, skip?: keyof Filters) =>
  (skip === 'day' || !f.day || l.date === f.day) && (skip === 'cat' || !f.cat || l.cat === f.cat) && (skip === 'sub' || !f.sub || l.sub === f.sub) &&
  (skip === 'staff' || !f.staff || l.staff === f.staff) && (skip === 'brand' || !f.brand || l.brand === f.brand);

export default function Dashboard() {
  const { user } = useAuth();
  const { data: ops } = useFetch<DashStats>('/dashboard/stats');
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState(''); // YYYY-MM | 7d | 30d | custom
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [lines, setLines] = useState<Line[]>([]);
  const [ly, setLy] = useState<Line[]>([]);
  const [manual, setManual] = useState<Manual>({});
  const [loadedKey, setLoadedKey] = useState('');
  const [metric, setMetric] = useState<Shown>('gsv');
  const [grain, setGrain] = useState<Grain>('day');
  const [f, setF] = useState<Filters>({});
  const [view, setView] = useState<View>('products');
  const [rev, setRev] = useState(0);
  const [params, setParams] = useSearchParams();
  const yearly = params.get('view') === 'year';
  const showYear = (on: boolean) => setParams(on ? { view: 'year' } : {}, { replace: true });

  const loadMeta = useCallback(async () => {
    try {
      const m: Meta = (await api.get('/sales/meta')).data.data;
      setMeta(m); setError('');
      return m;
    } catch { setError('Sales could not be loaded. Check your connection and refresh the page.'); return null; }
  }, []);
  useEffect(() => { loadMeta().then(m => { if (m?.maxDate) setPeriod(p => p || m.maxDate!.slice(0, 7)); }); }, [loadMeta]);

  useEffect(() => { api.get('/sales/dsr').then(r => setManual(r.data.data ?? {})).catch(() => { /* walk-ins stay blank */ }); }, []);

  // The chosen period. Every comparison on this page is with the same dates last year.
  const range = useMemo(() => {
    if (!meta?.minDate || !meta.maxDate || !period) return null;
    const max = meta.maxDate;
    if (/^\d{4}-\d{2}$/.test(period)) { const end = `${period}-${String(daysInMonth(period)).padStart(2, '0')}`; return { from: period + '-01', to: end < max ? end : max }; }
    if (period === 'custom') return !custom.from || !custom.to || custom.from > custom.to ? null : { ...custom };
    return { from: addDays(max, period === '7d' ? -6 : -29), to: max };
  }, [meta, period, custom]);

  const key = range ? `${range.from}|${range.to}|${rev}` : '';
  useEffect(() => {
    if (!range) return;
    let off = false;
    const get = (from: string, to: string) => api.get('/sales/lines', { params: { from, to } }).then(r => (r.data.data as RawLine[]).map(toLine).filter(isSale));
    Promise.all([get(range.from, range.to), meta!.minDate! <= yearBack(range.to) ? get(yearBack(range.from), yearBack(range.to)) : Promise.resolve([] as Line[])])
      .then(([now, past]) => { if (!off) { setLines(now); setLy(past); setLoadedKey(key); setError(''); } })
      .catch(() => { if (!off) setError('Sales could not be loaded. Check your connection and refresh the page.'); });
    return () => { off = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const canCost = !!meta?.canManage;
  const busy = !!range && loadedKey !== key;
  const now = useMemo(() => (range ? lines.filter(l => l.date >= range.from && l.date <= range.to) : []), [lines, range]);
  // Last year's lines, moved forward a year so they sit on this year's dates, and cut to the dates both years cover
  const before = useMemo(() => ly.map(l => ({ ...l, date: yearOn(l.date) })), [ly]);
  const span = useMemo(() => (range ? sharedSpan(before, range.from, range.to) : null), [before, range]);
  const sel = useMemo(() => now.filter(l => matches(l, f)), [now, f]);
  const total = useMemo(() => aggregate(sel), [sel]);
  const monthSales = useMemo(() => aggregate(now).gsv, [now]); // the target is for the whole store, so filters don't change it
  const dsr = useMemo(() => buildDsr(now, ly, manual, range?.from ?? '1', range?.to ?? '0'), [now, ly, manual, range]);
  // Both sides of each headline comparison. A last-year report compares everything; DSR figures can compare sales only.
  const yoy = useMemo((): { now: Agg; was: Agg | null; sales: number | null } => {
    if (span) {
      const cut = sel.filter(l => l.date >= span[0] && l.date <= span[1]), was = before.filter(l => l.date >= span[0] && l.date <= span[1] && matches(l, f));
      const a = aggregate(cut), b = aggregate(was);
      return { now: a, was: was.length ? b : null, sales: b.gsv > 0 ? (a.gsv / b.gsv - 1) * 100 : null };
    }
    if (f.cat || f.staff || f.brand) return { now: total, was: null, sales: null };
    if (f.day) { const d = dsr.days.find(x => x.date === f.day); return { now: total, was: null, sales: d?.ly ? (total.gsv / d.ly - 1) * 100 : null }; }
    return { now: total, was: null, sales: dsr.growth };
  }, [span, sel, before, f, total, dsr]);
  // Growth per category, subcategory or person in the chosen measure. Needs last year's report.
  const growthBy = (skip: keyof Filters, key: (l: Line) => string) => {
    const out = new Map<string, number>();
    if (!span) return out;
    const cut = (ls: Line[]) => ls.filter(l => l.date >= span[0] && l.date <= span[1] && matches(l, f, skip));
    const n = new Map(groupBy(cut(now), key).map(x => [x.key, x.a[metric]]));
    if (metric !== 'mrp') groupBy(cut(before), key).forEach(x => { if (x.a[metric] > 0) out.set(x.key, ((n.get(x.key) ?? 0) / x.a[metric] - 1) * 100); });
    return out;
  };
  const typedLy = useMemo(() => (!before.length && !f.cat && !f.staff && !f.brand ? new Map(dsr.days.filter(d => d.ly > 0).map(d => [d.date, d.ly])) : null), [before, f, dsr]);
  const saveDay = async (key: string, walking: number, lySale: number) => { setManual((await api.put('/sales/dsr', { key, walking, lySale })).data.data); };
  const toggle = (k: keyof Filters, v: string) => setF(o => ({ ...o, [k]: o[k] === v ? undefined : v, ...(k === 'cat' ? { sub: undefined } : {}) }));
  const changePeriod = (p: string) => {
    if (p === 'custom' && range) setCustom({ from: range.from, to: range.to });
    setPeriod(p); setF(o => ({ ...o, day: undefined }));
  };

  const months = meta?.months ?? [];

  const afterImport = async () => {
    const m = await loadMeta();
    if (m?.maxDate) { setPeriod(m.maxDate.slice(0, 7)); setF({}); setRev(r => r + 1); }
  };

  if (!meta) return <div className="sd">{error ? <div className="error-box">{error}</div> : <div className="loading">Loading sales…</div>}</div>;

  const chips = (Object.entries(f) as [keyof Filters, string | undefined][]).filter(([, v]) => v);
  return (
    <div className="sd">
      <header className="sd-head">
        <div>
          <h1>Sales</h1>
          <p>{[!yearly && range && meta.lines > 0 ? `${rangeName(range.from, range.to)}, compared with the same dates last year` : '', meta.maxDate ? `saved up to ${dayShort(meta.maxDate)}` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        {meta.canManage && <Upload onDone={afterImport} primary={!meta.lines} />}
      </header>
      {error && <div className="error-box" role="alert">{error}</div>}

      <div className="sd-tabs" role="tablist" aria-label="Sales view">
        <button role="tab" aria-selected={!yearly} className={yearly ? '' : 'on'} onClick={() => showYear(false)}>Monthly</button>
        <button role="tab" aria-selected={yearly} className={yearly ? 'on' : ''} onClick={() => showYear(true)}>Financial year</button>
      </div>

      {yearly ? (
        <FinancialYear key={rev} manual={manual} targets={meta.targets} canManage={meta.canManage} openMonth={m => { changePeriod(m); setF({}); showYear(false); }} />
      ) : !meta.lines ? (
        <section className="sd-card sd-empty">
          <h2>No sales saved yet</h2>
          <p>{meta.canManage ? 'Upload the Article Sale Report from FirstCry. It stays saved for every device, and uploading the same dates again replaces them.' : 'Ask your store admin to upload the Article Sale Report.'}</p>
        </section>
      ) : (
        <>
          <div className="sd-filters">
            <select aria-label="Period" value={period} onChange={e => changePeriod(e.target.value)}>
              {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
              <option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="custom">Choose dates</option>
            </select>
            {period === 'custom' && <>
              <input type="date" aria-label="From" value={custom.from} min={meta.minDate!} max={custom.to || meta.maxDate!} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} />
              <input type="date" aria-label="To" value={custom.to} min={custom.from || meta.minDate!} max={meta.maxDate!} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} />
            </>}
            {chips.map(([k, v]) => (
              <button key={k} className="sd-chip" onClick={() => toggle(k, v!)} aria-label={`Remove filter ${v}`}>{k === 'day' ? dayShort(v!) : v}<span aria-hidden>×</span></button>
            ))}
            {chips.length > 1 && <button className="sd-link" onClick={() => setF({})}>Clear all</button>}
            {!chips.length && <span className="sd-tip">Tap any bar, category or name to filter everything</span>}
          </div>

          <div className={busy ? 'sd-body busy' : 'sd-body'} aria-busy={busy}>
            <Kpis total={total} yoy={yoy} metric={metric} setMetric={setMetric} canCost={canCost} need={<PlanTiles meta={meta} period={period} sales={monthSales} dsr={dsr} />} />
            <div className="sd-row main">
              <Trend lines={now.filter(l => matches(l, f, 'day'))} before={before.filter(l => matches(l, f, 'day'))} typedLy={typedLy} range={range} metric={metric} grain={grain} setGrain={setGrain} day={f.day} pick={d => toggle('day', d)} />
              <Target meta={meta} period={period} all={now} onSaved={loadMeta} />
            </div>
            <DailyReport dsr={dsr} meta={meta} period={period} saveDay={saveDay} />
            <div className="sd-row half">
              <Categories lines={now.filter(l => matches(l, f, f.cat ? 'sub' : 'cat'))} metric={metric} f={f} toggle={toggle} growth={growthBy(f.cat ? 'sub' : 'cat', l => (f.cat ? l.sub : l.cat))} />
              <div className="sd-col">
                <Staff lines={now.filter(l => matches(l, f, 'staff'))} metric={metric} picked={f.staff} pick={s => toggle('staff', s)} growth={growthBy('staff', l => l.staff)} />
                <Attention lines={sel} before={span ? before.filter(l => l.date >= span[0] && l.date <= span[1] && matches(l, f)) : []} span={span} total={total} canCost={canCost} f={f} toggle={toggle} show={v => { setView(v); document.getElementById('sd-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} />
              </div>
            </div>
            <Detail lines={sel} brandLines={now.filter(l => matches(l, f, 'brand'))} view={view} setView={setView} canCost={canCost} brand={f.brand} pickBrand={b => toggle('brand', b)} />
          </div>
        </>
      )}

      {ops && (
        <nav className="sd-ops" aria-label="Store operations">
          {([['/stock', 'Open loads', ops.openLoads], ['/audits', 'Open audits', ops.openAudits], ['/sr', 'Open returns', ops.openSRs], ['/catalog', 'Items in catalogue', ops.catalogItems], ['/members', 'Members', ops.totalMembers], ['/stock', 'All loads', ops.totalLoads]] as [string, string, number][])
            .map(([to, label, n]) => <Link key={label} to={to}><b>{Number(n).toLocaleString('en-IN')}</b>{label}</Link>)}
        </nav>
      )}
    </div>
  );
}

// ── Target maths, shared by the headline tile and the target card ─────────────
function targetPlan(meta: Meta, period: string, sales: number) {
  if (!/^\d{4}-\d{2}$/.test(period)) return null;
  const days = daysInMonth(period), last = meta.maxDate!.slice(0, 7) === period ? +meta.maxDate!.slice(8) : days;
  const target = Number(meta.targets[period]) || 0, left = days - last, gap = target - sales;
  return { days, last, target, left, gap, perDay: left > 0 && gap > 0 ? gap / left : 0 };
}
// Last year comes from an uploaded report when there is one, otherwise from the figures typed into the DSR.
// Typed figures are compared only on the days that have them, so a half-filled month can't distort growth.
export interface DsrDay { date: string; a?: Agg; ly: number; lyA?: Agg; walking: number }
export interface Dsr { days: DsrDay[]; all: Agg; cmp: Agg; lyAll: Agg; now: number; ly: number; compared: number; source: 'report' | 'typed' | null; growth: number | null }
const yearOn = (d: string) => { const y = `${+d.slice(0, 4) + 1}${d.slice(4)}`; return y.endsWith('02-29') ? y.slice(0, 8) + '28' : y; };
// The dates a last-year report really covers. A gap of up to 3 days at either end is treated as the shop being closed.
function sharedSpan(before: Line[], from: string, to: string): [string, string] | null {
  if (!before.length) return null;
  let a = before[0].date, b = a;
  for (const l of before) { if (l.date < a) a = l.date; if (l.date > b) b = l.date; }
  return [daysBetween(from, a) > 3 ? a : from, daysBetween(b, to) > 3 ? b : to];
}
function buildDsr(now: Line[], ly: Line[], manual: Manual, from: string, to: string): Dsr {
  const n = new Map(groupBy(now, l => l.date).map(x => [x.key, x.a])), y = new Map(groupBy(ly, l => l.date).map(x => [x.key, x.a]));
  const report = ly.length > 0, days: DsrDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const m = manual[dsrKey(d)] ?? {}, lyA = report ? y.get(yearBack(d)) : undefined;
    days.push({ date: d, a: n.get(d), lyA, ly: report ? lyA?.gsv ?? 0 : Number(m.lySale) || 0, walking: Number(m.walking) || 0 });
  }
  const span = sharedSpan(ly.map(l => ({ ...l, date: yearOn(l.date) })), from, to), inSpan = (d: string) => !!span && d >= span[0] && d <= span[1];
  const used = report ? days.filter(d => inSpan(d.date)) : days.filter(d => d.ly > 0);
  const a = used.reduce((t, d) => t + (d.a?.gsv ?? 0), 0), b = used.reduce((t, d) => t + d.ly, 0);
  return { days, all: aggregate(now), cmp: report ? aggregate(now.filter(l => inSpan(l.date))) : aggregate(now), lyAll: aggregate(ly), now: a, ly: b, compared: used.length, source: b > 0 ? (report ? 'report' : 'typed') : null, growth: b > 0 ? (a / b - 1) * 100 : null };
}
const signed = (n: number) => `${n >= 0 ? '+' : ''}${pct(n)}`;
const jump = (id: string) => { const c = document.getElementById(id); c?.scrollIntoView({ behavior: 'smooth', block: 'center' }); c?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true }); };

function PlanTiles({ meta, period, sales, dsr }: { meta: Meta; period: string; sales: number; dsr: Dsr }) {
  const p = targetPlan(meta, period, sales);
  const [v, n] = !p ? ['–', 'Choose a month to see this']
    : !p.target ? ['Not set', meta.canManage ? 'Tap to set this month\'s target' : 'No target for this month']
    : p.gap <= 0 ? ['Done', `Target of ${rsShort(p.target)} reached`]
    : !p.left ? ['–', `Month over, missed by ${rsShort(p.gap)}`]
    : [rs(p.perDay), `For ${p.left} ${p.left === 1 ? 'day' : 'days'}, to reach ${rsShort(p.target)}`];
  const g = dsr.growth;
  return (
    <>
      <button className="sd-kpi plan" onClick={() => jump('sd-dsr')} title="Overall sales against the same dates last year">
        <span className="l">Growth over last year</span>
        <span className={`v ${g === null ? '' : g >= 0 ? 'up' : 'down'}`}>{g === null ? 'No data yet' : `${g >= 0 ? '▲' : '▼'} ${pct(Math.abs(g))}`}</span>
        <span className="n">{g === null ? 'Upload last year\'s sale report' : dsr.compared === dsr.days.length ? `${rsShort(dsr.ly)} on the same dates last year` : `${dsr.compared} of ${dsr.days.length} days have last year's sales`}</span>
      </button>
      <button className="sd-kpi plan" onClick={() => jump('sd-target')} title="Sales so far as a share of the monthly target">
        <span className="l">Target achieved</span><span className="v">{p?.target ? pct((sales / p.target) * 100) : p ? 'Not set' : '–'}</span>
        <span className="n">{!p ? 'Choose a month to see this' : !p.target ? 'Needs a monthly target' : p.gap > 0 ? `${rsShort(p.gap)} still to sell` : `${rsShort(-p.gap)} over target`}</span>
      </button>
      <button className="sd-kpi plan" onClick={() => jump('sd-target')} title="Sales left to reach the monthly target, divided by the days left">
        <span className="l">Sales needed per day</span><span className="v">{v}</span><span className="n">{n}</span>
        {p && p.perDay > 0 && <span className="d">Now averaging {rs(sales / p.last)}</span>}
      </button>
    </>
  );
}

// ── Daily sales report ───────────────────────────────────────────────────────
function DailyReport({ dsr, meta, period, saveDay }: { dsr: Dsr; meta: Meta; period: string; saveDay: (key: string, walking: number, lySale: number) => Promise<void> }) {
  const [all, setAll] = useState(false);
  const [edit, setEdit] = useState<{ d: string; walking: string; ly: string } | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { setAll(false); setEdit(null); }, [period]);
  const isMonth = /^\d{4}-\d{2}$/.test(period), monthTarget = isMonth ? Number(meta.targets[period]) || 0 : 0;
  // Same rolling rule as Retail Matrix: what is left of the target, shared over the days left
  const targets = useMemo(() => { let sold = 0; const n = isMonth ? daysInMonth(period) : 0; return dsr.days.map((d, i) => { const t = monthTarget ? Math.max(0, (monthTarget - sold) / (n - i)) : 0; sold += d.a?.gsv ?? 0; return t; }); }, [dsr, monthTarget, isMonth, period]);
  // Totals count each invoice once, even when a return on another day reuses its number
  const { gsv: sale, bills, qty } = dsr.all, walked = dsr.days.filter(d => d.walking > 0);
  const walking = walked.reduce((t, d) => t + d.walking, 0), walkedBills = walked.reduce((t, d) => t + (d.a?.bills ?? 0), 0);
  const report = dsr.source === 'report', lyBills = dsr.lyAll.bills, lyQty = dsr.lyAll.qty;
  const chg = (a: number, b: number) => (b > 0 ? (a / b - 1) * 100 : null);
  const Chg = ({ v }: { v: number | null }) => (v === null ? <span className="sd-mute">–</span> : <span className={v >= 0 ? 'up' : 'down'}>{signed(v)}</span>);
  const dash = <span className="sd-mute">–</span>;
  const partial = !!dsr.source && dsr.compared < dsr.days.length; // some days have no last-year figure yet
  const c = dsr.cmp;
  const rows: [string, string, string | null, number | null][] = [
    [partial ? `Overall sales, ${dsr.compared} matched days` : 'Overall sales', rs(dsr.source ? dsr.now : sale), dsr.source ? rs(dsr.ly) : null, dsr.growth],
    ['Bills', String(c.bills), report ? String(lyBills) : null, report ? chg(c.bills, lyBills) : null],
    ['Items sold', c.qty.toLocaleString('en-IN'), report ? lyQty.toLocaleString('en-IN') : null, report ? chg(c.qty, lyQty) : null],
    ['Average bill (AVPT)', c.bills ? rs(c.avg) : '–', report && lyBills ? rs(dsr.ly / lyBills) : null, report && lyBills ? chg(c.avg, dsr.ly / lyBills) : null],
    ['Items per bill (AUPT)', c.bills ? c.items.toFixed(2) : '–', report && lyBills ? (lyQty / lyBills).toFixed(2) : null, report && lyBills ? chg(c.items, lyQty / lyBills) : null],
  ];
  const list = dsr.days.map((d, i) => ({ d, t: targets[i] })).reverse(), shown = all ? list : list.slice(0, 7);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!edit) return;
    try { await saveDay(dsrKey(edit.d), Number(edit.walking) || 0, Number(edit.ly) || 0); setEdit(null); setMsg(''); }
    catch (x: any) { setMsg(x?.response?.data?.error || 'That day could not be saved. Try again.'); }
  };
  const first = dsr.days[0]?.date, lastDay = dsr.days[dsr.days.length - 1]?.date;
  return (
    <section className="sd-card" id="sd-dsr">
      <div className="sd-cardhead"><h2>Daily sales report</h2><span className="sd-mute sm">Whole store, not filtered</span></div>
      <div className="sd-dsr">
        <div>
          <table className="sd-yoy">
            <thead><tr><th>{first ? rangeName(first, lastDay) : ''}</th><th className="r">This year</th><th className="r">Last year</th><th className="r">Growth</th></tr></thead>
            <tbody>{rows.map(([k, a, b, c], i) => <tr key={k} className={i ? '' : 'lead'}><td>{k}</td><td className="r">{a}</td><td className="r">{b ?? dash}</td><td className="r"><Chg v={c} /></td></tr>)}</tbody>
          </table>
          <p className="sd-foot">{dsr.source === 'report' ? (partial ? `Last year\'s report covers ${dsr.compared} of these ${dsr.days.length} days, so only those are compared.` : 'Last year is taken from your saved sale report for the same dates.') : dsr.source === 'typed' ? `${partial ? `Sales are compared only on the ${dsr.compared} days that have a last-year figure.` : 'Last year\'s sales come from your DSR.'} Upload the ${yearBack(first).slice(0, 4)} sale report to compare bills, items, categories and staff too.` : first ? `Upload the sale report for ${rangeName(yearBack(first), yearBack(lastDay))} ${yearBack(first).slice(0, 4)} to see growth, or tap a date and type last year's sales.` : ''}</p>
        </div>
        <div className="sd-table">
          <table className="sd-days">
            <thead><tr><th>Date</th><th className="r">Target</th><th className="r">Sales</th><th className="r">Ach.</th><th className="r">Last year</th><th className="r">Growth</th><th className="r">Walk-ins</th><th className="r">Bills</th><th className="r">Conv.</th><th className="r">AUPT</th><th className="r">AVPT</th></tr></thead>
            <tbody>
              {shown.map(({ d, t }) => {
                const v = d.a?.gsv ?? 0, b = d.a?.bills ?? 0;
                return (
                  <React.Fragment key={d.date}>
                    <tr>
                      <td><button className="sd-link" title="Add walk-ins or last year's sales" onClick={() => { setMsg(''); setEdit(edit?.d === d.date ? null : { d: d.date, walking: d.walking ? String(d.walking) : '', ly: d.ly ? String(Math.round(d.ly)) : '' }); }}>{dayShort(d.date)}</button></td>
                      <td className="r">{t ? rs(t) : dash}</td><td className="r"><b>{rs(v)}</b></td>
                      <td className="r">{t ? <span className={v >= t ? 'up' : 'down'}>{Math.round((v / t) * 100)}%</span> : dash}</td>
                      <td className="r">{d.ly ? rs(d.ly) : dash}</td><td className="r"><Chg v={chg(v, d.ly)} /></td>
                      <td className="r">{d.walking || dash}</td><td className="r">{b}</td><td className="r">{d.walking ? `${Math.round((b / d.walking) * 100)}%` : dash}</td>
                      <td className="r">{b ? (d.a!.qty / b).toFixed(2) : dash}</td><td className="r">{b ? rs(v / b) : dash}</td>
                    </tr>
                    {edit?.d === d.date && <tr className="ed"><td colSpan={11}><form onSubmit={save}>
                      <label>Walk-ins<input type="number" min="0" inputMode="numeric" autoFocus value={edit.walking} onChange={e => setEdit({ ...edit, walking: e.target.value })} /></label>
                      <label>Last year's sales (₹)<input type="number" min="0" inputMode="numeric" value={edit.ly} disabled={report} title={report ? 'Taken from the uploaded report' : ''} onChange={e => setEdit({ ...edit, ly: e.target.value })} /></label>
                      <button className="sd-btn solid">Save {dayShort(d.date)}</button><button type="button" className="sd-link" onClick={() => setEdit(null)}>Cancel</button>
                      {msg && <span className="sd-msg bad" role="alert">{msg}</span>}
                    </form></td></tr>}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot><tr><td>Total</td><td className="r">{monthTarget ? rs(monthTarget) : '–'}</td><td className="r">{rs(sale)}</td><td className="r">{monthTarget ? `${Math.round((sale / monthTarget) * 100)}%` : '–'}</td><td className="r">{dsr.source ? rs(dsr.ly) : '–'}{partial && <small>{dsr.compared} days</small>}</td><td className="r"><Chg v={dsr.growth} />{partial && <small>same {dsr.compared} days</small>}</td><td className="r">{walking || '–'}</td><td className="r">{bills}</td><td className="r">{walking ? `${Math.round((walkedBills / walking) * 100)}%` : '–'}</td><td className="r">{bills ? (qty / bills).toFixed(2) : '–'}</td><td className="r">{bills ? rs(sale / bills) : '–'}</td></tr></tfoot>
          </table>
          {list.length > 7 && <button className="sd-link more" onClick={() => setAll(!all)}>{all ? 'Show last 7 days' : `Show all ${list.length} days`}</button>}
        </div>
      </div>
    </section>
  );
}

// ── Upload ───────────────────────────────────────────────────────────────────
function Upload({ onDone, primary }: { onDone: () => Promise<void>; primary: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'bad' | 'ask'; text: string; file?: File }>({ kind: 'idle', text: '' });
  // Several reports can be chosen at once. They are saved one by one; a problem file stops the queue and is named.
  const sendAll = async (files: File[]) => {
    let done = '';
    for (const x of files) {
      const r = await send(x, false, files.length > 1 ? x.name : '');
      if (!r) { if (done) await onDone(); return; }
      done = r;
    }
    if (files.length > 1) setState({ kind: 'ok', text: `Saved ${files.length} reports.` }); else if (done) setState({ kind: 'ok', text: done });
    await onDone();
  };
  const send = async (file: File, force = false, name = ''): Promise<string> => {
    setState({ kind: 'busy', text: '' });
    const body = new FormData(); body.append('file', file); if (force) body.append('force', '1');
    try {
      const d = (await api.post('/sales/import', body, { headers: { 'Content-Type': 'multipart/form-data' } })).data.data;
      const text = `Saved ${d.lines.toLocaleString('en-IN')} lines for ${rangeName(d.from, d.to)} ${d.to.slice(0, 4)}.`;
      if (force) { setState({ kind: 'ok', text }); await onDone(); }
      return text;
    } catch (e: any) {
      const r = e?.response?.data;
      setState(r?.code === 'FEWER_LINES' ? { kind: 'ask', text: name ? `${name}: ${r.error}` : r.error, file } : { kind: 'bad', text: `${name ? name + ': ' : ''}${r?.error || 'The report could not be uploaded. Try again.'}` });
      return '';
    }
  };
  return (
    <div className="sd-upload">
      <input ref={input} type="file" accept=".csv,text/csv" multiple hidden onChange={e => { const x = [...(e.target.files ?? [])]; e.target.value = ''; if (x.length) sendAll(x); }} />
      <button className={primary ? 'sd-btn solid' : 'sd-btn'} disabled={state.kind === 'busy'} onClick={() => input.current?.click()}>{state.kind === 'busy' ? 'Saving…' : 'Upload sale report'}</button>
      {state.text && <div className={`sd-msg ${state.kind}`} role="status">{state.text}
        {state.kind === 'ask' && <> Replace them? <button className="sd-link" onClick={() => send(state.file!, true)}>Replace</button> <button className="sd-link" onClick={() => setState({ kind: 'idle', text: '' })}>Cancel</button></>}
      </div>}
    </div>
  );
}

// ── Headline numbers. Each one also switches what the charts show ─────────────
function Kpis({ total, yoy, metric, setMetric, canCost, need }: { total: Agg; yoy: { now: Agg; was: Agg | null; sales: number | null }; metric: Shown; setMetric: (m: Shown) => void; canCost: boolean; need: React.ReactNode }) {
  const note = (k: Shown): string => {
    if (k === 'mrp') return !total.priced ? 'No MRPs found yet' : total.priced === total.sold ? `${pct((1 - total.pricedGsv / total.pricedMrp) * 100)} average discount` : `At least. MRP known for ${Math.round((total.priced / total.sold) * 100)}% of lines`;
    if (k === 'items') return `${total.qty.toLocaleString('en-IN')} items`;
    return '';
  };
  return (
    <div className="sd-kpis" role="group" aria-label="Choose what the charts show">
      {ORDER.filter(k => canCost || !METRICS[k].cost).map(k => {
        const d = k === 'gsv' ? yoy.sales : yoy.was && k !== 'mrp' && yoy.was[k] > 0 ? (yoy.now[k] / yoy.was[k] - 1) * 100 : null;
        return (
          <button key={k} className={metric === k ? 'sd-kpi on' : 'sd-kpi'} aria-pressed={metric === k} title={METRICS[k].hint} onClick={() => setMetric(k)}>
            <span className="l">{METRICS[k].label}</span>
            <span className="v">{METRICS[k].fmt(total[k])}</span>
            <span className="n">{note(k) || METRICS[k].hint}</span>
            {d !== null && <span className={`d ${Math.abs(d) < 0.5 || k === 'ctc' ? '' : d > 0 ? 'up' : 'down'}`}>{d >= 0 ? '▲' : '▼'} {Math.abs(d).toFixed(0)}% vs last year</span>}
          </button>
        );
      })}
      {need}
    </div>
  );
}

// ── Trend ────────────────────────────────────────────────────────────────────
function Trend({ lines, before, typedLy, range, metric, grain, setGrain, day, pick }: { lines: Line[]; before: Line[]; typedLy: Map<string, number> | null; range: { from: string; to: string } | null; metric: Shown; grain: Grain; setGrain: (g: Grain) => void; day?: string; pick: (d: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(700);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(e => setW(Math.max(260, e[0].contentRect.width)));
    ro.observe(box.current); return () => ro.disconnect();
  }, []);
  const M = METRICS[metric];
  const data = useMemo(() => {
    if (!range) return [];
    const keyOf = (d: string) => (grain === 'day' ? d : grain === 'week' ? weekStart(d) : d.slice(0, 7));
    const build = (ls: Line[], from: string, to: string) => {
      const g = new Map(groupBy(ls, l => keyOf(l.date)).map(x => [x.key, x.a]));
      const keys: string[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) { const k = keyOf(d); if (keys[keys.length - 1] !== k) keys.push(k); }
      return keys.map(k => ({ k, a: g.get(k) }));
    };
    const a = build(lines, range.from, range.to), b = new Map(build(before, range.from, range.to).map(x => [x.k, x.a]));
    // Typed last-year sales: a week or month is drawn only when all of its days have a figure
    const typed = new Map<string, number | null>();
    if (typedLy && metric === 'gsv') for (let d = range.from; d <= range.to; d = addDays(d, 1)) { const k = keyOf(d), v = typedLy.get(d), t = typed.get(k); typed.set(k, v === undefined || t === null ? null : (t ?? 0) + v); }
    return a.map(x => {
      const v = before.length ? b.get(x.k)?.[metric] ?? (x.k >= keyOf(before[0].date) && x.k <= keyOf(before[before.length - 1].date) ? 0 : null) : typed.get(x.k) ?? null;
      return { k: x.k, a: x.a, v: x.a ? x.a[metric] : 0, p: v === null ? null : { v } };
    });
  }, [lines, before, typedLy, range, metric, grain]);

  const H = 250, L = 46, R = 6, T = 24, B = 24;
  const hi0 = Math.max(0, ...data.map(d => Math.max(d.v, d.p?.v ?? 0))), lo0 = Math.min(0, ...data.map(d => d.v));
  const raw = (hi0 - lo0 || 1) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= raw)!;
  const hi = Math.ceil(hi0 / step) * step || step, lo = Math.floor(lo0 / step) * step;
  const y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const slot = (w - L - R) / Math.max(1, data.length), bw = Math.min(34, Math.max(3, slot - Math.max(2, slot * 0.28)));
  const x = (i: number) => L + slot * i + slot / 2;
  const every = Math.ceil(data.length / Math.max(2, Math.floor((w - L) / 62)));
  const name = (k: string, long = false) => (grain === 'month' ? monthName(k) : grain === 'week' ? `Week of ${dayShort(k)}` : long ? dayLong(k) : dayShort(k));
  const bar = (i: number, v: number) => { // rounded at the data end, square on the baseline
    const y0 = y(0), y1 = y(v), h = Math.abs(y1 - y0); if (h < 0.5) return '';
    const r = Math.min(4, bw / 2, h), l = x(i) - bw / 2, e = l + bw, s = v >= 0 ? 1 : -1;
    return `M${l},${y0}V${y1 + s * r}Q${l},${y1} ${l + r},${y1}H${e - r}Q${e},${y1} ${e},${y1 + s * r}V${y0}Z`;
  };
  const grid: number[] = []; for (let g = lo; g <= hi + step / 2; g += step) grid.push(g);
  const hasPast = data.some(d => d.p);
  const best = data.reduce((m, d, i) => (d.v > (data[m]?.v ?? -Infinity) ? i : m), 0);
  const h = hover !== null ? data[hover] : null;
  return (
    <section className="sd-card">
      <div className="sd-cardhead">
        <h2>{M.label} by {grain}</h2>
        <div className="sd-seg" role="group" aria-label="Group by">{(['day', 'week', 'month'] as Grain[]).map(g => <button key={g} className={grain === g ? 'on' : ''} aria-pressed={grain === g} onClick={() => setGrain(g)}>{g[0].toUpperCase() + g.slice(1)}</button>)}</div>
      </div>
      {hasPast && <div className="sd-legend"><span><i className="bar" />This year</span><span><i className="line" />Same dates last year</span></div>}
      <div className="sd-plot" ref={box} onPointerLeave={() => setHover(null)}>
        <svg width={w} height={H} role="group" aria-label={`${M.label} by ${grain}`}>
          {grid.map(g => <g key={g}><line x1={L} x2={w - R} y1={y(g)} y2={y(g)} className={Math.abs(g) < step / 1e6 ? 'base' : 'grid'} /><text x={L - 7} y={y(g) + 4} textAnchor="end">{M.axis(g)}</text></g>)}
          {data.map((d, i) => (
            <g key={d.k} className={`col${day && grain === 'day' && day !== d.k ? ' dim' : ''}${hover === i ? ' hot' : ''}`}
              {...(grain === 'day' ? { role: 'button', tabIndex: 0, 'aria-pressed': day === d.k, onClick: () => pick(d.k), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(d.k); } } } : { tabIndex: 0, role: 'img' })}
              aria-label={`${name(d.k, true)}: ${M.fmt(d.v)}`} onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <rect x={L + slot * i} y={T} width={slot} height={H - T} fill="transparent" />
              <path d={bar(i, d.v)} className="mark" />
              {i % every === 0 && <text x={x(i)} y={H - 6} textAnchor="middle">{grain === 'month' ? name(d.k).slice(0, 3) : grain === 'week' ? dayShort(d.k) : data.length <= 31 && i ? +d.k.slice(8) : dayShort(d.k)}</text>}
            </g>
          ))}
          {hasPast && <path className="prev" d={data.map((d, i) => (d.p ? `${i && data[i - 1].p ? 'L' : 'M'}${x(i)},${y(d.p.v)}${(!i || !data[i - 1].p) && !data[i + 1]?.p ? 'h.01' : ''}` : '')).join('')} />}
          {data.length > 1 && data[best].v > 0 && <text className="peak" x={Math.min(w - 32, Math.max(L + 28, x(best)))} y={y(data[best].v) - 7} textAnchor="middle">{M.fmt(data[best].v)}</text>}
        </svg>
        {h && hover !== null && (
          <div className="sd-tipbox" style={{ left: Math.min(w - 176, Math.max(0, x(hover) - 88)), top: 0 }}>
            <b>{M.fmt(h.v)}</b><span>{name(h.k, true)}</span>
            {h.p && <span>Last year: {M.fmt(h.p.v)}{h.p.v > 0 ? ` (${signed((h.v / h.p.v - 1) * 100)})` : ''}</span>}
            {metric !== 'bills' && <span>{h.a?.bills ?? 0} bills</span>}
          </div>
        )}
      </div>
    </section>
  );
}

// ── Monthly target ───────────────────────────────────────────────────────────
function Target({ meta, period, all, onSaved }: { meta: Meta; period: string; all: Line[]; onSaved: () => Promise<unknown> }) {
  const month = /^\d{4}-\d{2}$/.test(period) ? period : '';
  const target = month ? Number(meta.targets[month]) || 0 : 0;
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { setEdit(false); setMsg(''); }, [period]);
  const sales = useMemo(() => aggregate(all).gsv, [all]);
  if (!month) return <section className="sd-card sd-target" id="sd-target"><h2>Monthly target</h2><p className="sd-mute">Choose a month to see progress against its target.</p></section>;
  const { last, left, gap } = targetPlan(meta, month, sales)!;
  const done = target ? (sales / target) * 100 : 0, perDay = sales / last, expected = (last / daysInMonth(month)) * 100;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api.put('/sales/target', { month, target: Number(val) }); await onSaved(); setEdit(false); setMsg(''); }
    catch (x: any) { setMsg(x?.response?.data?.error || 'The target could not be saved. Try again.'); }
  };
  return (
    <section className="sd-card sd-target" id="sd-target">
      <div className="sd-cardhead"><h2>{monthName(month)} target</h2>{meta.canManage && target > 0 && !edit && <button className="sd-link" onClick={() => { setVal(String(target)); setEdit(true); }}>Change</button>}</div>
      {edit || (!target && meta.canManage) ? (
        <form onSubmit={save}>
          <label htmlFor="sd-t">Sales target in rupees</label>
          <div className="sd-inline"><input id="sd-t" type="number" min="0" inputMode="numeric" value={val} onChange={e => setVal(e.target.value)} placeholder="1200000" required /><button className="sd-btn solid">Save target</button></div>
          {msg && <div className="sd-msg bad" role="alert">{msg}</div>}
        </form>
      ) : !target ? <p className="sd-mute">No target is set for this month.</p> : (
        <>
          <div className="big">{done.toFixed(0)}%</div>
          <div className="sd-meter" role="img" aria-label={`${done.toFixed(0)}% of target reached`}><i style={{ width: `${Math.min(100, Math.max(0, done))}%` }} />{left > 0 && <u style={{ left: `${expected}%` }} />}</div>
          <p>{rsShort(sales)} of {rsShort(target)}</p>
          {gap <= 0 ? <p className="ok">Target reached, {rsShort(-gap)} ahead.</p> : left > 0 ? <p>Needs <b>{rs(gap / left)}</b> a day for the last {left} {left === 1 ? 'day' : 'days'}.</p> : <p>Missed by {rsShort(gap)}.</p>}
        </>
      )}
      <dl><div><dt>Average per day</dt><dd>{rs(perDay)}</dd></div>{left > 0 && <div><dt>Month at this pace</dt><dd>{rsShort(perDay * daysInMonth(month))}</dd></div>}</dl>
    </section>
  );
}

const Yoy = ({ v }: { v?: number }) => (v === undefined ? null : <span className={`yoy ${v >= 0 ? 'up' : 'down'}`}>{v >= 0 ? '▲' : '▼'} {Math.abs(v).toFixed(0)}% on last year</span>);

// ── Categories ───────────────────────────────────────────────────────────────
function Categories({ lines, metric, f, toggle, growth }: { lines: Line[]; metric: Shown; f: Filters; toggle: (k: keyof Filters, v: string) => void; growth: Map<string, number> }) {
  const inside = !!f.cat, M = METRICS[metric];
  const [all, setAll] = useState(false);
  const g = useMemo(() => groupBy(lines, l => (inside ? l.sub : l.cat)).sort((a, b) => b.a[metric] - a.a[metric]), [lines, inside, metric]);
  const max = Math.max(1e-9, ...g.map(x => Math.abs(x.a[metric]))), shown = all ? g : g.slice(0, 9);
  return (
    <section className="sd-card">
      <div className="sd-cardhead"><h2>{inside ? f.cat : `${M.label} by category`}</h2>{inside && <button className="sd-link" onClick={() => toggle('cat', f.cat!)}>All categories</button>}</div>
      <div className="sd-bars">
        {shown.map(x => {
          const on = inside ? f.sub === x.key : false, v = x.a[metric];
          return (
            <button key={x.key} className={inside && f.sub && !on ? 'dim' : ''} aria-pressed={on} onClick={() => toggle(inside ? 'sub' : 'cat', x.key)}>
              <span className="k">{x.key}</span><span className="val">{M.fmt(v)}</span>
              <span className="track"><i className={v < 0 ? 'neg' : ''} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /></span>
              <span className="sub">{x.a.qty.toLocaleString('en-IN')} {x.a.qty === 1 ? 'item' : 'items'}<Yoy v={growth.get(x.key)} /></span>
            </button>
          );
        })}
        {!g.length && <p className="sd-mute">No sales match these filters.</p>}
      </div>
      {g.length > 9 && <button className="sd-link more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${g.length}`}</button>}
    </section>
  );
}

// ── Staff ────────────────────────────────────────────────────────────────────
function Staff({ lines, metric, picked, pick, growth }: { lines: Line[]; metric: Shown; picked?: string; pick: (s: string) => void; growth: Map<string, number> }) {
  const g = useMemo(() => groupBy(lines, l => l.staff).sort((a, b) => b.a[metric] - a.a[metric]), [lines, metric]);
  const M = METRICS[metric], max = Math.max(1e-9, ...g.map(x => Math.abs(x.a[metric])));
  return (
    <section className="sd-card">
      <div className="sd-cardhead"><h2>{M.label} by team member</h2></div>
      <div className="sd-bars staff">
        {g.map(x => (
          <button key={x.key} className={picked && picked !== x.key ? 'dim' : ''} aria-pressed={picked === x.key} onClick={() => pick(x.key)}>
            <span className="k">{x.key}</span><span className="val">{M.fmt(x.a[metric])}</span>
            <span className="track"><i className={x.a[metric] < 0 ? 'neg' : ''} style={{ width: `${(Math.abs(x.a[metric]) / max) * 100}%` }} /></span>
            <span className="facts">
              {metric !== 'gsv' && <span><b>{rsShort(x.a.gsv)}</b> sales</span>}
              <span><b>{x.a.bills}</b> bills</span><span><b>{rs(x.a.avg)}</b> average</span><span><b>{x.a.items.toFixed(2)}</b> items a bill</span>
              <span><b>{Math.round((x.a.smallBills / Math.max(1, x.a.bills)) * 100)}%</b> small bills</span><Yoy v={growth.get(x.key)} />
            </span>
          </button>
        ))}
        {!g.length && <p className="sd-mute">No sales match these filters.</p>}
      </div>
      <p className="sd-foot">Small bills have 2 items or fewer.</p>
    </section>
  );
}

// ── Needs attention ──────────────────────────────────────────────────────────
function Attention({ lines, before, span, total, canCost, f, toggle, show }: { lines: Line[]; before: Line[]; span: [string, string] | null; total: Agg; canCost: boolean; f: Filters; toggle: (k: keyof Filters, v: string) => void; show: (v: View) => void }) {
  const items = useMemo(() => {
    const out: { t: string; s: string; go: string; act: () => void }[] = [];
    if (canCost) {
      const below = lines.filter(l => l.qty > 0 && l.gsv > 0 && (l.margin ?? 0) < 0);
      if (below.length) out.push({ t: `${below.length} lines sold below CTC`, s: `They sold for ${rs(-below.reduce((s, l) => s + l.margin!, 0))} less than they cost, before GST.`, go: 'See items', act: () => show('below') });
      if (!f.cat) groupBy(lines, l => l.cat).filter(x => x.a.gsv >= total.gsv * 0.02 && x.a.margin < 0).sort((a, b) => a.a.margin / a.a.nsv - b.a.margin / b.a.nsv).slice(0, 2)
        .forEach(x => out.push({ t: `${x.key} sold below CTC overall`, s: `Net sales of ${rs(x.a.nsv)} against a CTC of ${rs(x.a.ctc)}.`, go: 'Open category', act: () => toggle('cat', x.key) }));
    }
    if (before.length && span && !f.cat) {
      const cut = lines.filter(l => l.date >= span[0] && l.date <= span[1]);
      const p = new Map(groupBy(before, l => l.cat).map(x => [x.key, x.a.gsv])), n = new Map(groupBy(cut, l => l.cat).map(x => [x.key, x.a.gsv]));
      [...p].map(([k, v]) => ({ k, v, n: n.get(k) ?? 0 })).filter(x => x.v > 5000 && x.n < x.v * 0.8).sort((a, b) => a.n - a.v - (b.n - b.v)).slice(0, 2)
        .forEach(x => out.push({ t: `${x.k} is down ${Math.round((1 - x.n / x.v) * 100)}% on last year`, s: `${rsShort(x.n)} now, ${rsShort(x.v)} on the same dates last year.`, go: 'Open category', act: () => toggle('cat', x.k) }));
    }
    if (total.bills >= 10 && total.smallBills / total.bills > 0.4) out.push({ t: `${Math.round((total.smallBills / total.bills) * 100)}% of bills have 2 items or fewer`, s: `${total.smallBills} of ${total.bills} bills. Adding one item to each lifts sales without more footfall.`, go: '', act: () => {} });
    const ret = lines.filter(l => l.qty < 0);
    if (ret.length) out.push({ t: `${rs(-ret.reduce((s, l) => s + l.gsv, 0))} returned`, s: `${ret.length} return lines, already taken off sales.`, go: 'See returns', act: () => show('returns') });
    return out;
  }, [lines, before, span, total, canCost, f, toggle, show]);
  if (!items.length) return null;
  return (
    <section className="sd-card">
      <div className="sd-cardhead"><h2>Needs attention</h2></div>
      <ul className="sd-attn">{items.map(i => <li key={i.t}><div><b>{i.t}</b><span>{i.s}</span></div>{i.go && <button className="sd-link" onClick={i.act}>{i.go}</button>}</li>)}</ul>
    </section>
  );
}

// ── Detail table ─────────────────────────────────────────────────────────────
function Detail({ lines, brandLines, view, setView, canCost, brand, pickBrand }: { lines: Line[]; brandLines: Line[]; view: View; setView: (v: View) => void; canCost: boolean; brand?: string; pickBrand: (b: string) => void }) {
  const [n, setN] = useState(10);
  const [sort, setSort] = useState<'gsv' | 'qty' | 'ctc' | 'margin'>('gsv');
  useEffect(() => { setN(10); setSort(view === 'below' ? 'margin' : 'gsv'); }, [view]);
  const rows = useMemo(() => {
    const src = view === 'below' ? lines.filter(l => l.qty > 0 && l.gsv > 0 && (l.margin ?? 0) < 0) : view === 'returns' ? lines.filter(l => l.qty < 0) : view === 'brands' ? brandLines : lines.filter(l => l.cat !== 'Consumables');
    const g = groupBy(src, l => (view === 'brands' ? l.brand : view === 'sizes' ? l.size : l.name));
    const dir = view === 'below' || view === 'returns' ? 1 : -1; // biggest loss or return first
    return g.sort((a, b) => dir * (a.a[sort] - b.a[sort]));
  }, [lines, brandLines, view, sort]);
  const views: [View, string][] = [['products', 'Products'], ['brands', 'Brands'], ['sizes', 'Sizes'], ...(canCost ? [['below', 'Below CTC'] as [View, string]] : []), ['returns', 'Returns']];
  const Th = ({ k, children }: { k: typeof sort; children: React.ReactNode }) => <th className="r" aria-sort={sort === k ? 'descending' : 'none'}><button className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{children}</button></th>;
  return (
    <section className="sd-card" id="sd-detail">
      <div className="sd-cardhead"><h2>Details</h2><div className="sd-seg" role="group" aria-label="Show">{views.map(([v, l]) => <button key={v} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => setView(v)}>{l}</button>)}</div></div>
      <div className="sd-table">
        <table>
          <thead><tr><th>{view === 'brands' ? 'Brand' : view === 'sizes' ? 'Size' : 'Product'}</th><Th k="qty">Items</Th><Th k="gsv">Sales</Th><th className="r">MRP</th>{canCost && <><Th k="ctc">CTC</Th>{view === 'below' && <Th k="margin">Loss</Th>}</>}</tr></thead>
          <tbody>
            {rows.slice(0, n).map(x => (
              <tr key={x.key} className={brand === x.key && view === 'brands' ? 'on' : ''}>
                <td>{view === 'brands' ? <button className="sd-link" onClick={() => pickBrand(x.key)}>{x.key}</button> : <span className="nm" title={x.key}>{x.key}</span>}{(view === 'products' || view === 'below' || view === 'returns') && <small>{x.lines[0].brand} · {x.lines[0].cat}</small>}</td>
                <td className="r">{x.a.qty.toLocaleString('en-IN')}</td>
                <td className="r">{rs(x.a.gsv)}</td>
                <td className="r">{x.a.priced === x.a.sold ? rs(x.a.mrp) : <span className="sd-mute" title="MRP is not known for all of these items">–</span>}</td>
                {canCost && <><td className="r">{rs(x.a.ctc)}</td>{view === 'below' && <td className="r neg">{rs(-x.a.margin)}</td>}</>}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="sd-mute">Nothing here for these filters.</p>}
      </div>
      {rows.length > n && <button className="sd-link more" onClick={() => setN(n + 25)}>Show more ({(rows.length - n).toLocaleString('en-IN')} left)</button>}
      <p className="sd-foot">A dash under MRP means it isn't in your catalogue or inward stock.{canCost ? ' CTC excludes GST; sales and MRP include it.' : ''}</p>
    </section>
  );
}
