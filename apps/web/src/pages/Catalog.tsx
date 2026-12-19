import React, { useRef, useState, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useFetch } from '../hooks/useFetch';
import { api } from '../lib/api';
import ProductImage from '../components/ProductImage';

interface InvReport { id: string; importedAt: string; importedBy: string; totalQty: number; rowCount: number; }
interface CatalogCategoryRow { category: string; totalQty: number; totalMrp: number; totalCtc: number; productCount: number; subCount: number; brands: string; subcategoryList: string; }
interface CatalogSubcategoryRow { subcategory: string; totalQty: number; totalMrp: number; totalCtc: number; productCount: number; brands: string; }
interface ArticleProduct { id: string; fcId: string | null; productId: string; productName: string; brand: string; mrp: number; ctc: number; age: string | null; gender: string | null; quantity: number; }

type View = 'categories' | 'subcategories' | 'articles';

function fmtQty(n: number | null | undefined) { return Number(n || 0).toLocaleString('en-IN'); }
function fmtRs(n: number | null | undefined) {
  return `Rs.${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function ctcPct(mrp: number, ctc: number) {
  return mrp > 0 ? ((ctc / mrp) * 100).toFixed(2) : '0.00';
}
function truncateList(s: string, maxLen = 120): string {
  if (!s) return '';
  const parts = s.split(',').map(b => b.trim()).filter(Boolean);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const next = out ? out + ', ' + parts[i] : parts[i];
    if (next.length > maxLen) {
      return out + ' & more...';
    }
    out = next;
  }
  return out;
}

function truncateBrands(s: string, maxLen = 100): string {
  return truncateList(s, maxLen);
}

export default function Catalog() {
  const navigate = useNavigate();
  const [view, setView] = useState<View>('categories');
  const [selCategory, setSelCategory] = useState('');
  const [selSubcategory, setSelSubcategory] = useState('');
  const [importing, setImporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean; preview?: string[] } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [tick, setTick] = useState(0);
  const bump = useCallback(() => setTick(t => t + 1), []);
  const [searchId, setSearchId] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchMsg, setSearchMsg] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<Array<ArticleProduct & { category: string; subcategory: string }> | null>(null);
  const [highlightProductId, setHighlightProductId] = useState<string | null>(null);

  // FC Live Price state: productId → 'loading' | 'error' | number | null
  const [fcPrices, setFcPrices] = useState<Record<string, 'loading' | 'error' | number | null>>({});
  const [fetchingAll, setFetchingAll] = useState(false);
  const [fIdName, setFIdName] = useState('');
  const [fBrand, setFBrand] = useState('');
  const [fAge, setFAge] = useState('');
  const [fGender, setFGender] = useState('');
  const [fQty, setFQty] = useState('');
  const [fMrp, setFMrp] = useState('');
  const [fCtc, setFCtc] = useState('');
  const clearColFilters = () => { setFIdName(''); setFBrand(''); setFAge(''); setFGender(''); setFQty(''); setFMrp(''); setFCtc(''); };
  useEffect(() => { clearColFilters(); }, [selCategory, selSubcategory]);

  // Reset FC prices when subcategory/products change
  useEffect(() => { setFcPrices({}); setFetchingAll(false); }, [selCategory, selSubcategory]);

  async function fetchFcPrice(productId: string) {
    if (!productId || !/^\d+$/.test(productId)) return;
    setFcPrices(prev => ({ ...prev, [productId]: 'loading' }));
    try {
      const res = await api.get(`/catalog/fcprice/${productId}`);
      const price = res.data?.price;
      setFcPrices(prev => ({ ...prev, [productId]: price !== undefined ? price : null }));
    } catch {
      setFcPrices(prev => ({ ...prev, [productId]: 'error' }));
    }
  }

  async function fetchAllPrices() {
    if (fetchingAll || artProducts.length === 0) return;
    setFetchingAll(true);
    for (const p of artProducts) {
      if (!p.productId || !/^\d+$/.test(p.productId)) continue;
      await fetchFcPrice(p.productId);
      // Small delay to avoid hammering the site
      await new Promise(r => setTimeout(r, 400));
    }
    setFetchingAll(false);
  }

  const { data: latestReport } = useFetch<InvReport | null>('/catalog/inventory/latest', { _tick: tick });
  const { data: activeAudits, refetch: refetchAudits } = useFetch<Array<{ id: string; category: string; subcategory: string; startedAt: string }>>('/audits/active-list', { _tick: tick });
  // Map: category → active audit id (for "Scan Products" buttons)
  const activeAuditMap = new Map((activeAudits ?? []).map(a => [a.category, a]));

  const catUrl = '/catalog/categories';
  const subUrl = selCategory ? `/catalog/categories/${encodeURIComponent(selCategory)}` : null;
  const artUrl = selCategory && selSubcategory
    ? `/catalog/categories/${encodeURIComponent(selCategory)}/${encodeURIComponent(selSubcategory)}`
    : null;

  const { data: categories, loading: catLoading } = useFetch<CatalogCategoryRow[]>(catUrl, { _tick: tick });
  const { data: subcategories, loading: subLoading } = useFetch<CatalogSubcategoryRow[]>(subUrl ?? '', { _tick: tick }, { skip: !subUrl });
  const { data: products, loading: artLoading } = useFetch<ArticleProduct[]>(artUrl ?? '', { _tick: tick }, { skip: !artUrl });

  const grandTotal    = (categories ?? []).reduce((s, c) => s + (c.totalQty || 0), 0);
  const grandTotalMrp = (categories ?? []).reduce((s, c) => s + (c.totalMrp || 0), 0);
  const grandTotalCtc = (categories ?? []).reduce((s, c) => s + (c.totalCtc || 0), 0);

  function goCategory(cat: string) { setSelCategory(cat); setSelSubcategory(''); setView('subcategories'); }
  function goSubcategory(sub: string) { setSelSubcategory(sub); setView('articles'); }
  function navHome() { setView('categories'); setSelCategory(''); setSelSubcategory(''); }
  function navCategory() { setView('subcategories'); setSelSubcategory(''); }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = searchId.trim();
    if (!q) return;
    setSearching(true); setSearchMsg(null); setSearchResults(null);
    try {
      const res = await api.get(`/catalog/search?q=${encodeURIComponent(q)}`);
      const items: Array<ArticleProduct & { category: string; subcategory: string }> = res.data.data ?? [];
      if (items.length === 0) {
        setSearchMsg(`No product found for "${q}"`);
        return;
      }
      setSearchResults(items);
    } catch {
      setSearchMsg('Search failed. Try again.');
    } finally {
      setSearching(false);
    }
  }

  function clearSearch() {
    setSearchId(''); setSearchResults(null); setSearchMsg(null); setHighlightProductId(null);
  }

  function goToProduct(hit: ArticleProduct & { category: string; subcategory: string }) {
    setHighlightProductId(hit.productId);
    setSelCategory(hit.category ?? '');
    setSelSubcategory(hit.subcategory ?? '');
    setView('articles');
    setSearchResults(null);
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true); setMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/catalog/import-inventory', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const d = res.data.data;
      setMsg({ text: `✓ Imported ${d.rowCount} rows — Total Qty: ${d.totalQty.toLocaleString('en-IN')}`, ok: true });
      setView('categories'); bump();
    } catch (err: any) {
      const respData = err?.response?.data;
      setMsg({ text: `✗ ${respData?.error ?? err?.message ?? 'Import failed'}`, ok: false, preview: respData?.preview });
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function syncFromLoads() {
    setSyncing(true); setMsg(null);
    try {
      const res = await api.post('/catalog/sync-from-loads', {});
      const d = res.data.data;
      setMsg({ text: `✓ Synced ${d.synced} products from closed loads into catalog`, ok: true });
      bump();
    } catch (err: any) {
      setMsg({ text: `✗ ${err?.response?.data?.error ?? 'Sync failed'}`, ok: false });
    } finally { setSyncing(false); }
  }

  async function startAudit(category: string, subcategory = '') {
    try {
      const res = await api.post('/audits', { category, subcategory });
      const auditId = res.data.data?.id;
      if (auditId) navigate(`/audits/${auditId}?new=1`);
    } catch (err: any) {
      setMsg({ text: `✗ ${err?.response?.data?.error ?? 'Failed to start audit'}`, ok: false });
    }
  }

  async function endAudit(auditId: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm('End this audit? This cannot be undone.')) return;
    try {
      await api.patch(`/audits/${auditId}/close`);
      bump(); refetchAudits();
    } catch (err: any) {
      setMsg({ text: `✗ ${err?.response?.data?.error ?? 'Failed to end audit'}`, ok: false });
    }
  }

  const loading = catLoading || subLoading || artLoading;
  const hasCatalogData = (categories ?? []).length > 0;
  const hasReport = !!(latestReport && latestReport.id);

  // Subcategory totals
  const subTotalQty  = (subcategories ?? []).reduce((s, r) => s + (r.totalQty || 0), 0);
  const subTotalMrp  = (subcategories ?? []).reduce((s, r) => s + (r.totalMrp || 0), 0);
  const subTotalCtc  = (subcategories ?? []).reduce((s, r) => s + (r.totalCtc || 0), 0);

  // Article totals (products is now a flat array from /catalog/categories/:cat/:sub)
  const allArt = products ?? [];
  const uniq = (f: (p: ArticleProduct) => string | number | null | undefined) =>
    [...new Set(allArt.map(f).filter(v => v !== null && v !== undefined && v !== ''))] as (string | number)[];
  const brandOpts = (uniq(p => p.brand) as string[]).sort();
  const ageOpts = (uniq(p => p.age) as string[]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const genderOpts = (uniq(p => String(p.gender || '').toLowerCase()) as string[]).sort();
  const mrpOpts = (uniq(p => p.mrp) as number[]).sort((a, b) => a - b);
  const ctcOpts = (uniq(p => p.ctc) as number[]).sort((a, b) => a - b);
  const anyColFilter = !!(fIdName || fBrand || fAge || fGender || fQty || fMrp || fCtc);
  const q = fIdName.trim().toLowerCase();
  const artProducts = allArt.filter(p =>
    (!q || String(p.productId).toLowerCase().includes(q) || String(p.fcId || '').toLowerCase().includes(q) || p.productName.toLowerCase().includes(q)) &&
    (!fBrand || p.brand === fBrand) && (!fAge || p.age === fAge) &&
    (!fGender || String(p.gender || '').toLowerCase() === fGender) &&
    (!fQty || (fQty === 'in' ? (p.quantity || 0) > 0 : (p.quantity || 0) <= 0)) &&
    (!fMrp || String(p.mrp) === fMrp) && (!fCtc || String(p.ctc) === fCtc));
  const artTotalQty = artProducts.reduce((s, p) => s + (p.quantity || 0), 0);
  const artTotalMrp = artProducts.reduce((s, p) => s + (p.quantity || 0) * (p.mrp || 0), 0);
  const artTotalCtc = artProducts.reduce((s, p) => s + (p.quantity || 0) * (p.ctc || 0), 0);

  return (
    <>
      {/* ── Header bar ── */}
      <div className="page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {view !== 'categories' && (
            <button className="btn btn-ghost btn-sm" onClick={view === 'articles' ? navCategory : navHome}>← Back</button>
          )}
          <div>
            <div className="page-title">Catalog</div>
            <div className="page-sub" style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', fontSize: 12 }}>
              <span style={{ cursor: view !== 'categories' ? 'pointer' : 'default', color: view !== 'categories' ? 'var(--brand)' : 'inherit', textDecoration: view !== 'categories' ? 'underline' : 'none' }} onClick={navHome}>All Categories</span>
              {selCategory && (<><span style={{ color: 'var(--text2)' }}>›</span><span style={{ cursor: view === 'articles' ? 'pointer' : 'default', color: view === 'articles' ? 'var(--brand)' : 'inherit', textDecoration: view === 'articles' ? 'underline' : 'none' }} onClick={view === 'articles' ? navCategory : undefined}>{selCategory}</span></>)}
              {selSubcategory && (<><span style={{ color: 'var(--text2)' }}>›</span><span>{selSubcategory}</span></>)}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Search bar — Product ID / Brand / MRP / Age */}
          <form onSubmit={handleSearch} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              type="text"
              value={searchId}
              onChange={e => { setSearchId(e.target.value); setSearchMsg(null); if (!e.target.value.trim()) { setSearchResults(null); } }}
              placeholder="Search ID, Brand, MRP, Age…"
              style={{ padding: '5px 10px', fontSize: 12, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', width: 200, outline: 'none' }}
            />
            <button className="btn btn-ghost btn-sm" type="submit" disabled={searching || !searchId.trim()}>
              {searching ? '⟳' : '🔍'}
            </button>
            {searchResults !== null && (
              <button className="btn btn-ghost btn-sm" type="button" onClick={clearSearch} style={{ color: 'var(--red)' }}>✕</button>
            )}
          </form>
          <button className="btn btn-ghost btn-sm" disabled={syncing} onClick={syncFromLoads}>
            {syncing ? '⟳ Syncing…' : '⟳ Sync from Loads'}
          </button>
          <input ref={fileRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={handleImport} />
          <button className="btn btn-brand btn-sm" disabled={importing} onClick={() => fileRef.current?.click()}>
            {importing ? '⟳ Importing…' : '↑ Update Inventory'}
          </button>
        </div>
      </div>

      {/* Status message */}
      {msg && (
        <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 6, fontSize: 13, fontWeight: 500, background: msg.ok ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)', color: msg.ok ? 'var(--green)' : 'var(--red)', border: `1px solid ${msg.ok ? 'rgba(16,185,129,0.25)' : 'rgba(239,68,68,0.25)'}` }}>
          {msg.text}
          <button onClick={() => setMsg(null)} style={{ float: 'right', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', fontSize: 14 }}>✕</button>
          {msg.preview && msg.preview.length > 0 && (
            <pre style={{ marginTop: 8, padding: '8px 10px', borderRadius: 4, fontSize: 11, fontFamily: 'monospace', background: 'rgba(0,0,0,0.15)', color: 'inherit', whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 200, overflowY: 'auto' }}>
              {msg.preview.join('\n')}
            </pre>
          )}
        </div>
      )}

      {/* Search not-found message */}
      {searchMsg && (
        <div style={{ marginBottom: 10, padding: '8px 14px', borderRadius: 6, fontSize: 13, fontWeight: 500, background: 'rgba(239,68,68,0.1)', color: 'var(--red)', border: '1px solid rgba(239,68,68,0.25)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {searchMsg}
          <button onClick={() => setSearchMsg(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit', fontSize: 14 }}>✕</button>
        </div>
      )}

      {/* Search Results Panel */}
      {searchResults !== null && (
        <div className="card" style={{ padding: 0, marginBottom: 16 }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>
              Search Results — {searchResults.length} product{searchResults.length !== 1 ? 's' : ''} for "{searchId}"
            </span>
            <button className="btn btn-ghost btn-sm" onClick={clearSearch} style={{ color: 'var(--red)' }}>✕ Clear</button>
          </div>
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: 60 }}></th>
                  <th>Product ID</th>
                  <th>Product Name</th>
                  <th>Brand</th>
                  <th>Age</th>
                  <th style={{ textAlign: 'right' }}>MRP</th>
                  <th style={{ textAlign: 'right' }}>Qty</th>
                  <th>Category</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {searchResults.map(p => (
                  <tr key={p.id}>
                    <td style={{ padding: '6px 8px' }}>
                      <ProductImage productId={p.productId} size={44} />
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>{p.productId}</td>
                    <td style={{ fontSize: 13, maxWidth: 280 }}>{p.productName}</td>
                    <td style={{ fontSize: 12, color: 'var(--text2)' }}>{p.brand || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text2)' }}>{p.age || '—'}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmtRs(p.mrp)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtQty(p.quantity)}</td>
                    <td style={{ fontSize: 11, color: 'var(--text2)' }}>
                      <div>{(p as any).category}</div>
                      <div style={{ fontSize: 10 }}>{(p as any).subcategory}</div>
                    </td>
                    <td>
                      <button
                        className="btn btn-ghost btn-sm"
                        style={{ fontSize: 11 }}
                        onClick={() => goToProduct(p as any)}
                      >
                        Go →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {loading && <div className="loading">Loading…</div>}

      {/* No inventory */}
      {!loading && !hasCatalogData && !catLoading && view === 'categories' && (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>📦</div>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>No Inventory Data</div>
          <div style={{ color: 'var(--text2)', marginBottom: 20 }}>Upload your daily stock report CSV to see category-wise inventory.</div>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
            <button className="btn btn-brand" onClick={() => fileRef.current?.click()}>↑ Upload Inventory CSV</button>
            <button className="btn btn-ghost" onClick={syncFromLoads} disabled={syncing}>⟳ Sync from Loads</button>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════
          CATEGORIES VIEW — table of top-level cats
          ══════════════════════════════════════════ */}
      {view === 'categories' && hasCatalogData && !catLoading && (
        <div className="card" style={{ padding: 0 }}>
          {/* Grand total header */}
          <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 4 }}>Select Category below to view products</div>
            <div style={{ fontSize: 13, color: '#c00', fontWeight: 600 }}>
              Total Qty: {fmtQty(grandTotal)} | Total MRP: {fmtRs(grandTotalMrp)} | Total CTC: {fmtRs(grandTotalCtc)}
            </div>
            {hasReport && (
              <div style={{ fontSize: 11, color: 'var(--text2)', marginTop: 4 }}>
                Last updated: {latestReport?.importedAt ? new Date(latestReport.importedAt).toLocaleDateString('en-IN') : ''} by {latestReport?.importedBy ?? ''}
              </div>
            )}
          </div>

          {/* Category rows — neeviz list style */}
          {(categories ?? []).map((cat) => (
            <div key={cat.category} style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* Category name link */}
                <button
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#00c', fontSize: 18, fontWeight: 700, textDecoration: 'underline', textAlign: 'left' }}
                  onClick={() => goCategory(cat.category)}
                >
                  - {cat.category || '(Uncategorised)'}
                </button>
                {/* Stats line */}
                <div style={{ fontSize: 12, color: '#c00', fontWeight: 600, marginTop: 3 }}>
                  Total Qty: {fmtQty(cat.totalQty)} | Total MRP: {fmtRs(cat.totalMrp)} | Total CTC: {fmtRs(cat.totalCtc)} | CTC Percentage : {ctcPct(cat.totalMrp, cat.totalCtc)}%
                </div>
                {/* Subcategory list as text */}
                {cat.subcategoryList && (
                  <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 3 }}>
                    {truncateList(cat.subcategoryList, 150)}
                  </div>
                )}
              </div>
              {/* Audit button(s) */}
              {(() => {
                const active = activeAuditMap.get(cat.category);
                if (active) return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0, marginTop: 4 }}>
                    <button className="btn btn-brand btn-sm" style={{ fontSize: 11 }} onClick={() => navigate(`/audits/${active.id}`)}>Scan Products</button>
                    <button className="btn btn-ghost btn-sm" style={{ fontSize: 11, color: 'var(--red)' }} onClick={(e) => endAudit(active.id, e)}>End Audit</button>
                  </div>
                );
                return (
                  <button className="btn btn-ghost btn-sm" style={{ fontSize: 11, flexShrink: 0, marginTop: 4 }} onClick={() => startAudit(cat.category)}>
                    Start Audit
                  </button>
                );
              })()}
            </div>
          ))}
        </div>
      )}

      {/* ══════════════════════════════════════════
          SUBCATEGORIES VIEW — styled rows with brands
          ══════════════════════════════════════════ */}
      {view === 'subcategories' && !subLoading && (
        <div className="card" style={{ padding: 0 }}>
          {/* Selected category header */}
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 2 }}>You selected :</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{selCategory}</div>
            <div style={{ fontSize: 13, color: '#c00', fontWeight: 600, marginTop: 4 }}>
              Total Qty: {fmtQty(subTotalQty)} | Total MRP: {fmtRs(subTotalMrp)} | Total CTC: {fmtRs(subTotalCtc)} | CTC Percentage : {ctcPct(subTotalMrp, subTotalCtc)}%
            </div>
            <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>Select Sub-Category below to view products</div>
          </div>

          {/* Subcategory rows */}
          {(subcategories ?? []).length === 0 && (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--text2)' }}>No subcategories found.</div>
          )}
          {(subcategories ?? []).map((sub) => (
            <div key={sub.subcategory} style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* Subcategory name link */}
                <button
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#00c', fontSize: 17, fontWeight: 700, textDecoration: 'underline', textAlign: 'left' }}
                  onClick={() => goSubcategory(sub.subcategory)}
                >
                  {sub.subcategory || '(no subcategory)'}
                </button>
                {/* Stats line */}
                <div style={{ fontSize: 12, color: '#c00', fontWeight: 600, marginTop: 3 }}>
                  Total Qty: {fmtQty(sub.totalQty)}
                  {sub.totalMrp > 0 && (
                    <> | Total MRP: {fmtRs(sub.totalMrp)} | Total CTC: {fmtRs(sub.totalCtc)} | CTC Percentage : {ctcPct(sub.totalMrp, sub.totalCtc)}%</>
                  )}
                </div>
                {/* Brands */}
                {sub.brands && (
                  <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 3 }}>
                    <strong>Brands:</strong> {truncateBrands(sub.brands)}
                  </div>
                )}
              </div>
              {/* Start Audit button */}
              <button className="btn btn-ghost btn-sm" style={{ fontSize: 11, flexShrink: 0, marginTop: 2 }} onClick={() => startAudit(selCategory, sub.subcategory)}>
                Start Audit
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ══════════════════════════════════════════
          ARTICLES VIEW — individual products table
          ══════════════════════════════════════════ */}
      {view === 'articles' && !artLoading && (
        <>
          {/* Back navigation links */}
          <div style={{ marginBottom: 14, fontSize: 13, textAlign: 'center' }}>
            <span>Back to : </span>
            <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#00c', textDecoration: 'underline', fontSize: 13, padding: 0 }} onClick={navHome}>Category List</button>
            <span> | </span>
            <button style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#00c', textDecoration: 'underline', fontSize: 13, padding: 0 }} onClick={navCategory}>Sub-Category List</button>
          </div>

          {/* Selected header */}
          <div className="card" style={{ padding: '14px 20px', marginBottom: 12 }}>
            <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 2 }}>You selected :</div>
            <div style={{ fontSize: 17, fontWeight: 600 }}>
              <button style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#00c', textDecoration: 'underline', fontWeight: 700, fontSize: 17 }} onClick={navCategory}>{selCategory}</button>
              <span style={{ fontWeight: 400, color: 'var(--text1)' }}> &gt; {selSubcategory}</span>
            </div>
            <div style={{ fontSize: 13, color: '#c00', fontWeight: 600, marginTop: 6 }}>
              Total Qty: {fmtQty(artTotalQty)} Pcs. | Total MRP: {fmtRs(artTotalMrp)} | Total CTC : {fmtRs(artTotalCtc)}
            </div>
          </div>

          {/* Products table */}
          <div className="card" style={{ padding: 0 }}>
            {allArt.length === 0 ? (
              <div style={{ padding: 32, textAlign: 'center', color: 'var(--text2)' }}>
                No products found. Upload the stock CSV to populate the catalog.
              </div>
            ) : (
              <>
                {/* Fetch All bar */}
                <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontSize: 12, color: 'var(--text2)' }}>
                    {fetchingAll ? `⟳ Fetching live prices… (${Object.values(fcPrices).filter(v => v !== 'loading').length}/${artProducts.length})` : 'FC Live Price — fetches current discount price from FirstCry.com'}
                  </span>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={fetchingAll}
                    onClick={fetchAllPrices}
                    style={{ fontSize: 12, whiteSpace: 'nowrap' }}
                  >
                    {fetchingAll ? '⟳ Fetching…' : '🔄 Fetch All Prices'}
                  </button>
                </div>
                <div className="tbl-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 70 }}></th>
                        <th style={{ width: 100 }}>Id</th>
                        <th>Product Name</th>
                        <th style={{ textAlign: 'right' }}>Available Quantity</th>
                        <th style={{ textAlign: 'right' }}>MRP</th>
                        <th style={{ textAlign: 'right' }}>CTC</th>
                        <th style={{ textAlign: 'right', minWidth: 110 }}>FC Live Price</th>
                      </tr>
                      <tr>
                        <th></th>
                        <th><input value={fIdName} onChange={e => setFIdName(e.target.value)} placeholder="ID…" style={{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }} /></th>
                        <th>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            <select value={fBrand} onChange={e => setFBrand(e.target.value)} style={{ ...{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }, width: 'auto', flex: 1, minWidth: 90 }}><option value="">Brand: all</option>{brandOpts.map(b => <option key={b} value={b}>{b}</option>)}</select>
                            <select value={fAge} onChange={e => setFAge(e.target.value)} style={{ ...{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }, width: 'auto', flex: 1, minWidth: 80 }}><option value="">Age: all</option>{ageOpts.map(a => <option key={a} value={a}>{a}</option>)}</select>
                            <select value={fGender} onChange={e => setFGender(e.target.value)} style={{ ...{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }, width: 'auto', flex: 1, minWidth: 80 }}><option value="">Gender: all</option>{genderOpts.map(g => <option key={g} value={g}>{g}</option>)}</select>
                          </div>
                        </th>
                        <th><select value={fQty} onChange={e => setFQty(e.target.value)} style={{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }}><option value="">All</option><option value="in">In stock</option><option value="out">Zero</option></select></th>
                        <th><select value={fMrp} onChange={e => setFMrp(e.target.value)} style={{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }}><option value="">All</option>{mrpOpts.map(m => <option key={m} value={String(m)}>{m}</option>)}</select></th>
                        <th><select value={fCtc} onChange={e => setFCtc(e.target.value)} style={{ width: '100%', fontSize: 12, padding: '4px 4px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', fontWeight: 400 }}><option value="">All</option>{ctcOpts.map(m => <option key={m} value={String(m)}>{m}</option>)}</select></th>
                        <th style={{ textAlign: 'right' }}>{anyColFilter && <button className="btn btn-ghost btn-sm" style={{ fontSize: 11, color: 'var(--red)' }} onClick={clearColFilters}>✕ Clear filters</button>}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {artProducts.map((p) => {
                        const fcId = p.fcId || p.productId;
                        const isHighlighted = highlightProductId && p.productId === highlightProductId;
                        const priceState = fcPrices[p.productId];
                        const hasNumericId = /^\d+$/.test(p.productId);
                        return (
                          <tr key={p.id} style={isHighlighted ? { background: 'rgba(251,191,36,0.18)', outline: '2px solid #f59e0b' } : undefined} ref={isHighlighted ? (el => el?.scrollIntoView({ behavior: 'smooth', block: 'center' })) : undefined}>
                            {/* Product image */}
                            <td style={{ padding: '8px 10px' }}>
                              <ProductImage productId={p.productId} size={56} />
                            </td>
                            {/* FC Id */}
                            <td style={{ fontSize: 12, color: 'var(--text2)', verticalAlign: 'top', paddingTop: 12 }}>{fcId}</td>
                            {/* Product name + subtitle */}
                            <td style={{ verticalAlign: 'top', paddingTop: 10 }}>
                              <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--text1)', lineHeight: 1.3 }}>{p.productName}</div>
                              {(p.brand || p.age || p.gender) && (
                                <div style={{ fontSize: 11, color: 'var(--text2)', marginTop: 3 }}>
                                  {[p.brand, p.age, p.gender].filter(Boolean).join(' · ')}
                                </div>
                              )}
                            </td>
                            {/* Available Qty */}
                            <td style={{ textAlign: 'right', fontWeight: 700, verticalAlign: 'top', paddingTop: 12 }}>
                              {fmtQty(p.quantity)} Pcs
                            </td>
                            {/* MRP */}
                            <td style={{ textAlign: 'right', verticalAlign: 'top', paddingTop: 12 }}>
                              {fmtRs(p.mrp)}
                            </td>
                            {/* CTC */}
                            <td style={{ textAlign: 'right', verticalAlign: 'top', paddingTop: 12 }}>
                              {fmtRs(p.ctc)}
                            </td>
                            {/* FC Live Price */}
                            <td style={{ textAlign: 'right', verticalAlign: 'top', paddingTop: 10 }}>
                              {!hasNumericId ? (
                                <span style={{ fontSize: 11, color: 'var(--text3)' }}>N/A</span>
                              ) : priceState === 'loading' ? (
                                <span style={{ fontSize: 12, color: 'var(--text2)' }}>⟳</span>
                              ) : priceState === 'error' ? (
                                <span style={{ fontSize: 11, color: 'var(--red)', cursor: 'pointer' }} title="Click to retry" onClick={() => fetchFcPrice(p.productId)}>✗ retry</span>
                              ) : typeof priceState === 'number' ? (
                                <span style={{ fontWeight: 700, fontSize: 14, color: priceState < p.mrp ? 'var(--green)' : 'var(--text1)', fontVariantNumeric: 'tabular-nums' }}>
                                  {fmtRs(priceState)}
                                  {priceState < p.mrp && (
                                    <div style={{ fontSize: 10, color: 'var(--green)', fontWeight: 500 }}>
                                      {Math.round((1 - priceState / p.mrp) * 100)}% off MRP
                                    </div>
                                  )}
                                </span>
                              ) : priceState === null ? (
                                <span style={{ fontSize: 11, color: 'var(--text3)' }}>Not found</span>
                              ) : (
                                <button
                                  style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer', fontSize: 11, color: 'var(--text2)', padding: '3px 7px' }}
                                  disabled={fetchingAll}
                                  onClick={() => fetchFcPrice(p.productId)}
                                >
                                  🔄
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr style={{ background: 'var(--bg2)', fontWeight: 600 }}>
                        <td colSpan={3} style={{ textAlign: 'right', fontSize: 12, color: 'var(--text2)', paddingRight: 12 }}>{anyColFilter ? `Filtered Total (${artProducts.length} of ${allArt.length} products)` : `Grand Total (${artProducts.length} products)`}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtQty(artTotalQty)} Pcs</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtRs(artTotalMrp)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{fmtRs(artTotalCtc)}</td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}
