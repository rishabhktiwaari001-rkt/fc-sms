import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import ProductImage from '../components/ProductImage';
import PrintLabelButton from '../components/PrintLabelButton';

interface Found {
  productId: string; fcId: string; productName: string; brand?: string; category?: string; subcategory?: string;
  gender?: string; age?: string | null; mrp: number; ctc: number; quantity: number;
  eoss?: { id?: string; offer?: string; couponCode?: string; matchedStatus?: string } | null;
  confidence?: number; why?: string;
}
interface Result {
  mode: 'exact' | 'visual' | 'weak' | 'similar' | 'text' | 'none';
  searched?: { items: number; pool: number; subs: string[]; brand: string; keywords: string[]; size?: string; colour?: string };
  checked?: number;
  read: { ids?: string[]; brand?: string; name?: string; item_type?: string; color?: string; gender?: string; size_text?: string; notes?: string };
  ids?: string[];
  items: Found[];
}

/** Shrink the phone photo before upload: faster and cheaper, still readable. */
function shrink(file: File, max = 1400): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => (b ? resolve(b) : reject(new Error('Could not read photo'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read photo')); };
    img.src = url;
  });
}

const selStyle = { padding: '9px 8px', fontSize: 14, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)', minWidth: 0 } as const;

export default function IdentifyItem() {
  const camRef = useRef<HTMLInputElement>(null);
  const galRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [hint, setHint] = useState('');
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [opts, setOpts] = useState<{ categories: { category: string; subcategories: string[] }[]; brands: string[]; ages: string[]; colours: string[] }>({ categories: [], brands: [], ages: [], colours: [] });
  const [cat, setCat] = useState('');
  const [sub, setSub] = useState('');
  const [brandSel, setBrandSel] = useState('');
  const [sizeSel, setSizeSel] = useState('');
  const [colourSel, setColourSel] = useState('');
  const [eossMark, setEossMark] = useState<Record<string, string>>({});
  async function confirmItem(it: Found) {
    if (!it.eoss?.id) { setEossMark(m => ({ ...m, [it.productId]: 'none' })); return; }
    try {
      await api.patch(`/eoss/${it.eoss.id}/status`, { status: 'matched' });
      setEossMark(m => ({ ...m, [it.productId]: 'matched' }));
    } catch { setEossMark(m => ({ ...m, [it.productId]: 'error' })); }
  }
  useEffect(() => { api.get('/identify/options').then(r => setOpts(r.data)).catch(() => {}); }, []);
  const subOptions = opts.categories.find(c => c.category === cat)?.subcategories ?? [];

  async function run(file: File | null, text: string) {
    if (!file && !text.trim() && !cat && !sub && !brandSel && !sizeSel && !colourSel) { setErr('Take a photo, pick a category, or type a description first'); return; }
    setErr(null); setRes(null); setBusy(true);
    if (file) setPreview(URL.createObjectURL(file));
    try {
      const form = new FormData();
      if (file) form.append('photo', await shrink(file), 'photo.jpg');
      if (text.trim()) form.append('hint', text.trim());
      if (cat) form.append('category', cat);
      if (sub) form.append('subcategory', sub);
      if (brandSel) form.append('brand', brandSel);
      if (sizeSel) form.append('size', sizeSel);
      if (colourSel) form.append('colour', colourSel);
      const r = await api.post('/identify', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      setRes(r.data);
    } catch (e: any) {
      setErr(e?.response?.data?.error ?? e?.message ?? 'Something went wrong');
    } finally { setBusy(false); }
  }
  function handle(file?: File | null) {
    if (!file) return;
    setLastFile(file);
    setPreview(URL.createObjectURL(file));
    setRes(null); setErr(null);
  }

  const readLine = res ? [res.read.brand, (res.read as any).subcategories?.[0], (res.read as any).colors, res.read.size_text && `size ${res.read.size_text}`].filter(Boolean).join(' · ') : '';

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <div className="page-header" style={{ marginBottom: 14 }}>
        <div>
          <div className="page-title">📷 Identify Item</div>
          <div className="page-sub">Take a photo of the price tag (best) or the product, and find it in the catalog</div>
        </div>
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-brand" disabled={busy} onClick={() => camRef.current?.click()}>📷 Take photo</button>
          <button className="btn btn-ghost" disabled={busy} onClick={() => galRef.current?.click()}>🖼 Choose from gallery</button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 8, marginTop: 12 }}>
          <select value={cat} onChange={e => { setCat(e.target.value); setSub(''); }} style={selStyle}>
            <option value="">Category (optional)</option>
            {opts.categories.map(c => <option key={c.category} value={c.category}>{c.category}</option>)}
          </select>
          <select value={sub} onChange={e => setSub(e.target.value)} disabled={!cat} style={selStyle}>
            <option value="">Sub-category</option>
            {subOptions.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select value={brandSel} onChange={e => setBrandSel(e.target.value)} style={selStyle}>
            <option value="">Brand (optional)</option>
            {opts.brands.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={sizeSel} onChange={e => setSizeSel(e.target.value)} style={selStyle}>
            <option value="">Size / age (optional)</option>
            {opts.ages.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={colourSel} onChange={e => setColourSel(e.target.value)} style={selStyle}>
            <option value="">Colour (optional)</option>
            {opts.colours.map(c => <option key={c} value={c}>{c.replace(/\b\w/g, m => m.toUpperCase())}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <input
            type="text" value={hint} onChange={e => setHint(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') run(lastFile, hint); }}
            placeholder="Brand or description (optional) — e.g. Little Kangaroos duck set"
            style={{ flex: 1, padding: '9px 10px', fontSize: 14, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg1)', color: 'var(--text1)' }}
          />
          <button className="btn btn-brand" disabled={busy || (!hint.trim() && !lastFile && !cat && !sub && !brandSel && !sizeSel && !colourSel)} onClick={() => run(lastFile, hint)}>
            {res ? 'Search again' : '🔍 Find item'}
          </button>
        </div>
        <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
          onChange={e => { handle(e.target.files?.[0]); e.target.value = ''; }} />
        <input ref={galRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={e => { handle(e.target.files?.[0]); e.target.value = ''; }} />
        <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 10 }}>
          Steps: take the photo, pick the Category and Sub-category (and Brand if you know it), then tap Find item. A photo of the tag with its number gives an exact match without any of this.
        </div>
        {preview && <img src={preview} alt="" style={{ marginTop: 12, maxWidth: '100%', maxHeight: 220, borderRadius: 8, border: '1px solid var(--border)' }} />}
        {busy && <div style={{ marginTop: 12, fontWeight: 600 }}>⏳ Reading photo and comparing with your catalog… (about 10 seconds)</div>}
        {err && <div style={{ marginTop: 12, color: 'var(--red)' }}>⚠️ {err}</div>}
      </div>

      {res && (
        <div className="card" style={{ padding: 16 }}>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 10 }}>
            AI read: {readLine || 'nothing clear'}{res.read.ids?.length ? ` · ID ${res.read.ids.join(', ')}` : ''}
          </div>
          {res.mode === 'exact' && <div style={{ fontWeight: 700, color: 'var(--green)', marginBottom: 10 }}>✓ Exact match from the tag</div>}
          {res.mode === 'visual' && (
            <div style={{ fontWeight: 700, color: 'var(--green)', marginBottom: 10 }}>
              Matched by comparing photos with your in-stock catalog. Best match first — confirm on the tag, and check the size on the tag:
            </div>
          )}
          {res.mode === 'weak' && (
            <div style={{ fontWeight: 700, color: '#b45309', marginBottom: 10 }}>
              Not sure — these look the closest, but none is a clear match. Check each against the item and its tag:
            </div>
          )}
          {res.mode === 'text' && (
            <div style={{ fontWeight: 700, color: '#b45309', marginBottom: 10 }}>Best matches for your description (in-stock first). Check the size on the tag:</div>
          )}
          {res.mode === 'similar' && (
            <div style={{ fontWeight: 700, color: '#b45309', marginBottom: 10 }}>
              {res.ids?.length ? `ID ${res.ids.join(', ')} is not in your catalog. ` : 'No readable ID. '}
              Closest styles — tap the right one by its photo (sizes can't be told apart from a photo; check the tag):
            </div>
          )}
          {res.mode === 'none' && <div style={{ fontWeight: 700, color: 'var(--red)' }}>No confident match{res.checked ? ` among ${res.checked} similar in-stock items` : ''}. Add the brand or a few words in the description box above and tap Search again, or photograph the tag.</div>}
          {res.searched && (
            <div style={{ fontSize: 11, color: 'var(--text2)', marginBottom: 8 }}>
              Compared photos of {res.searched.items} catalog items{res.searched.brand ? ` (brand ${res.searched.brand})` : ''}{res.searched.size ? ` · size ${res.searched.size}` : ''}{res.searched.colour ? ` · colour ${res.searched.colour}` : ''}; looked for: {res.searched.keywords.slice(0, 6).join(', ') || '—'}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {res.items.map((it, idx) => (
              <div key={it.productId} style={{ display: 'flex', gap: 12, padding: 10, border: res.mode === 'visual' && idx === 0 ? '2px solid var(--green)' : '1px solid var(--border)', borderRadius: 8 }}>
                <ProductImage productId={it.productId} size={72} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {it.confidence != null && <div style={{ fontSize: 11, fontWeight: 700, color: idx === 0 && res.mode === 'visual' ? 'var(--green)' : 'var(--text2)' }}>{idx === 0 && res.mode === 'visual' ? 'BEST MATCH · ' : ''}{it.confidence}% sure{it.why ? ` — ${it.why}` : ''}</div>}
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{it.productName}</div>
                  <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>
                    FC ID {it.fcId} · {[it.category, it.subcategory].filter(Boolean).join(' > ')}{it.brand ? ` · ${it.brand}` : ''}
                  </div>
                  <div style={{ fontSize: 13, marginTop: 4 }}>
                    MRP ₹{Number(it.mrp).toLocaleString('en-IN')} · CTC ₹{Number(it.ctc).toLocaleString('en-IN')} · In catalog stock: <b>{it.quantity}</b>
                  </div>
                  {it.eoss && (
                    <div style={{ fontSize: 12, marginTop: 4 }}>
                      EOSS: <b style={{ color: 'var(--brand)' }}>{it.eoss.offer || '—'}</b>
                      {it.eoss.couponCode ? ` · Coupon ${it.eoss.couponCode}` : ''} · {eossMark[it.productId] === 'matched' ? 'matched' : it.eoss.matchedStatus}
                    </div>
                  )}
                  <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <PrintLabelButton item={{ fcId: it.fcId, productName: it.productName, mrp: it.mrp, age: it.age, brand: it.brand }} />
                    {eossMark[it.productId] === 'matched' || (it.eoss?.matchedStatus === 'matched' && !eossMark[it.productId]) ? (
                      <span className="chip chip-green">Marked matched in EOSS ✓</span>
                    ) : eossMark[it.productId] === 'none' ? (
                      <span className="chip chip-red">Not in the EOSS list</span>
                    ) : eossMark[it.productId] === 'error' ? (
                      <span className="chip chip-red">Could not update EOSS — try again</span>
                    ) : (
                      <button className="btn btn-brand" style={{ fontSize: 13, padding: '6px 12px' }} onClick={() => confirmItem(it)}>✓ This is the item — check &amp; mark in EOSS</button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
