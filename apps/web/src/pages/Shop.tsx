import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './shop.css';

type Item = { id: string; pid: string; name: string; brand: string; category: string; sub: string; age: string; gender: string; mrp: number };
type Cat = { name: string; count: number; subs: { name: string; count: number }[] };
type Meta = { store: { name: string; whatsapp: string }; categories: Cat[]; ages: string[] };
type CartLine = Item & { qty: number };

const PAGE = 48;
const CART_KEY = 'fc_shop_cart_v1';
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const img = (pid: string) => `https://cdn.fcglcdn.com/brainbees/images/products/219x265/${pid}a.webp`;

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const j = await r.json();
  if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load');
  return j.data as T;
}

function Thumb({ pid, alt }: { pid: string; alt: string }) {
  const [bad, setBad] = useState(false);
  if (!pid || bad) return <div className="shop-noimg" aria-hidden>No photo</div>;
  return <img src={img(pid)} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />;
}

type Detail = Item & { description: string; variants: { id: string; pid: string; age: string; mrp: number }[] };
const imgFull = (pid: string, l: string) => `https://cdn.fcglcdn.com/brainbees/images/products/438x531/${pid}${l}.webp`;
const imgThumb = (pid: string, l: string) => `https://cdn.fcglcdn.com/brainbees/images/products/219x265/${pid}${l}.webp`;
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

function DetailView({ id, onClose, onPick, qtyIn, setQty, add }: {
  id: string; onClose: () => void; onPick: (id: string) => void; qtyIn: (id: string) => number;
  setQty: (id: string, q: number) => void; add: (it: Item) => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState('');
  const [bad, setBad] = useState<Record<string, boolean>>({});
  const [cur, setCur] = useState('a');

  useEffect(() => {
    setD(null); setErr(''); setBad({}); setCur('a');
    get<Detail>('/api/public/item/' + encodeURIComponent(id)).then(setD).catch(e => setErr(e.message));
    window.scrollTo(0, 0);
  }, [id]);

  const letters = LETTERS.filter(l => !bad[l]);
  const q = d ? qtyIn(d.id) : 0;
  const lines = (d?.description || '').split('\n').map(x => x.trim()).filter(Boolean);

  return (
    <div className="shop-detail">
      <div className="shop-detail-bar">
        <button onClick={onClose}>← Back</button>
        <span>{d?.sub || d?.category || ''}</span>
      </div>
      {err && <div className="shop-err">{err}</div>}
      {!d && !err && <div className="shop-empty">Loading…</div>}
      {d && (
        <div className="shop-detail-body">
          <div className="shop-gallery">
            <div className="shop-bigimg">
              {bad[cur] ? <div className="shop-noimg">No photo</div> :
                <img key={d.pid + cur} src={imgFull(d.pid, cur)} alt={d.name} referrerPolicy="no-referrer" onError={() => setBad(b => ({ ...b, [cur]: true }))} />}
            </div>
            {letters.length > 1 && (
              <div className="shop-thumbs">
                {letters.map(l => (
                  <button key={l} className={cur === l ? 'on' : ''} onClick={() => setCur(l)} aria-label={`Photo ${l}`}>
                    <img src={imgThumb(d.pid, l)} alt="" referrerPolicy="no-referrer" onError={() => setBad(b => ({ ...b, [l]: true }))} />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="shop-dinfo">
            {d.brand && <div className="shop-brand">{d.brand}</div>}
            <h2>{d.name}</h2>
            <div className="shop-mrp big"><small>MRP</small> {inr(d.mrp)} <em>Inclusive of all taxes</em></div>
            <div className="shop-meta">
              {d.gender && <span className="pill alt">{d.gender}</span>}
              {d.sub && <span className="pill">{d.sub}</span>}
            </div>
            {d.variants.length > 0 && (
              <div className="shop-sizes">
                <div className="lbl">Age / size</div>
                <div className="opts">
                  {d.variants.map(v => (
                    <button key={v.id} className={v.id === d.id ? 'on' : ''} onClick={() => v.id !== d.id && onPick(v.id)}>
                      {v.age || 'Free size'}{qtyIn(v.id) > 0 ? ' ✓' : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="shop-dbuy">
              {q === 0 ? <button className="shop-add wide" onClick={() => add(d)}>Add to my list</button> : (
                <div className="shop-step">
                  <button onClick={() => setQty(d.id, q - 1)} aria-label="Remove one">−</button>
                  <span>{q}</span>
                  <button onClick={() => setQty(d.id, q + 1)} aria-label="Add one more">+</button>
                </div>
              )}
              <small>In stock at our store · code {d.id}</small>
            </div>
            {lines.length > 0 && (
              <div className="shop-desc">
                <h3>Product details</h3>
                {lines.map((l, i) => <p key={i}>{l}</p>)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Shop() {
  const params = new URLSearchParams(window.location.search);
  const locked = params.get('lock') === '1' && !!params.get('category');

  const [meta, setMeta] = useState<Meta | null>(null);
  const [category, setCategory] = useState(params.get('category') || '');
  const [sub, setSub] = useState(params.get('sub') || '');
  const [age, setAge] = useState(params.get('age') || '');
  const [brand, setBrand] = useState(params.get('brand') || '');
  const [gender, setGender] = useState(params.get('gender') || '');
  const [sort, setSort] = useState(params.get('sort') || '');
  const [q, setQ] = useState(params.get('q') || '');
  const [qLive, setQLive] = useState(params.get('q') || '');

  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [brands, setBrands] = useState<string[]>([]);
  const [ages, setAges] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [detailId, setDetailId] = useState(params.get('item') || '');
  const pushed = useRef(false);
  const openItem = (id: string) => {
    if (!detailId) { window.history.pushState(null, '', window.location.href); pushed.current = true; }
    setDetailId(id);
  };
  const closeItem = () => {
    if (pushed.current) { pushed.current = false; window.history.back(); } else setDetailId('');
  };
  useEffect(() => {
    const onPop = () => { pushed.current = false; setDetailId(new URLSearchParams(window.location.search).get('item') || ''); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const [cart, setCart] = useState<Record<string, CartLine>>(() => {
    try { return JSON.parse(localStorage.getItem(CART_KEY) || '{}'); } catch { return {}; }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [custName, setCustName] = useState(() => { try { return localStorage.getItem('fc_shop_name') || ''; } catch { return ''; } });
  const reqId = useRef(0);

  useEffect(() => { document.title = 'Shop · FirstCry Chowk Lucknow'; }, []);
  useEffect(() => { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* ignore */ } }, [cart]);
  useEffect(() => { try { localStorage.setItem('fc_shop_name', custName); } catch { /* ignore */ } }, [custName]);
  useEffect(() => { const t = setTimeout(() => setQ(qLive.trim()), 350); return () => clearTimeout(t); }, [qLive]);

  useEffect(() => {
    get<Meta>('/api/public/meta').then(setMeta).catch(e => setErr(e.message));
  }, []);

  // keep the address bar in sync so the link can be copied/shared
  useEffect(() => {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (sub) p.set('sub', sub);
    if (age) p.set('age', age);
    if (brand) p.set('brand', brand);
    if (gender) p.set('gender', gender);
    if (sort) p.set('sort', sort);
    if (q) p.set('q', q);
    if (locked) p.set('lock', '1');
    if (detailId) p.set('item', detailId);
    const s = p.toString();
    window.history.replaceState(null, '', window.location.pathname + (s ? '?' + s : ''));
  }, [category, sub, age, brand, gender, sort, q, locked, detailId]);

  const qs = useCallback((offset: number) => {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (sub) p.set('sub', sub);
    if (age) p.set('age', age);
    if (brand) p.set('brand', brand);
    if (gender) p.set('gender', gender);
    if (sort) p.set('sort', sort);
    if (q) p.set('q', q);
    p.set('limit', String(PAGE));
    p.set('offset', String(offset));
    return p.toString();
  }, [category, sub, age, brand, gender, sort, q]);

  useEffect(() => {
    const id = ++reqId.current;
    setLoading(true); setErr('');
    get<{ total: number; items: Item[]; brands: string[]; ages: string[] }>('/api/public/items?' + qs(0))
      .then(d => {
        if (id !== reqId.current) return;
        setItems(d.items); setTotal(d.total); setBrands(d.brands); setAges(d.ages);
      })
      .catch(e => { if (id === reqId.current) setErr(e.message); })
      .finally(() => { if (id === reqId.current) setLoading(false); });
  }, [qs]);

  const loadMore = async () => {
    const id = reqId.current;
    setLoading(true);
    try {
      const d = await get<{ items: Item[] }>('/api/public/items?' + qs(items.length));
      if (id === reqId.current) setItems(prev => [...prev, ...d.items]);
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  };

  const curCat = useMemo(() => meta?.categories.find(c => c.name === category), [meta, category]);

  const pickCategory = (c: string) => { setCategory(c); setSub(''); setBrand(''); setAge(''); };
  const pickSub = (s: string) => { setSub(s); setBrand(''); };

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(''), 1600); };
  const add = (it: Item) => {
    setCart(c => ({ ...c, [it.id]: { ...it, qty: (c[it.id]?.qty || 0) + 1 } }));
    flash('Added to your list');
  };
  const setQty = (id: string, qty: number) => setCart(c => {
    const n = { ...c };
    if (qty <= 0) delete n[id]; else n[id] = { ...n[id], qty };
    return n;
  });

  const lines = Object.values(cart);
  const count = lines.reduce((s, l) => s + l.qty, 0);
  const totalMrp = lines.reduce((s, l) => s + l.qty * l.mrp, 0);

  const sendWhatsApp = () => {
    const store = meta?.store;
    const body = [
      `Hello ${store?.name || 'FirstCry'}! I would like to know about these items:`,
      '',
      ...lines.map((l, i) => `${i + 1}. ${l.name}${l.age ? ` | Size: ${l.age}` : ''} | MRP ${inr(l.mrp)}${l.qty > 1 ? ` x ${l.qty}` : ''} | Code: ${l.id}`),
      '',
      `Total MRP: ${inr(totalMrp)}`,
      custName.trim() ? `Name: ${custName.trim()}` : '',
      'Please confirm availability.',
    ].filter((x, i, a) => x !== '' || (a[i - 1] !== '' && i !== a.length - 1)).join('\n');
    const base = store?.whatsapp ? `https://wa.me/${store.whatsapp}` : 'https://wa.me/';
    window.open(`${base}?text=${encodeURIComponent(body)}`, '_blank');
  };

  const shareView = async () => {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (sub) p.set('sub', sub);
    if (age) p.set('age', age);
    if (brand) p.set('brand', brand);
    if (gender) p.set('gender', gender);
    if (category) p.set('lock', '1');
    const url = window.location.origin + '/shop' + (p.toString() ? '?' + p.toString() : '');
    try {
      if ((navigator as any).share) { await (navigator as any).share({ title: meta?.store.name || 'Shop', url }); return; }
      await navigator.clipboard.writeText(url);
      flash('Link copied');
    } catch { flash(url); }
  };

  const heading = sub || category || 'All products';
  const filtersActive = !!(age || brand || gender || q);

  const cartSheet = (
        <div className="shop-sheet-wrap" onClick={() => setCartOpen(false)}>
          <section className="shop-sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label="My list">
            <div className="shop-sheet-head">
              <h2>My list</h2>
              <button onClick={() => setCartOpen(false)} aria-label="Close">✕</button>
            </div>
            {lines.length === 0 ? <div className="shop-empty">Your list is empty. Tap “Add” on the items you like.</div> : (
              <>
                <ul className="shop-lines">
                  {lines.map(l => (
                    <li key={l.id}>
                      <div className="shop-lthumb"><Thumb pid={l.pid} alt="" /></div>
                      <div className="shop-ltext">
                        <div className="n">{l.name}</div>
                        <div className="s">{l.age ? `Size ${l.age} · ` : ''}{inr(l.mrp)}</div>
                      </div>
                      <div className="shop-step small">
                        <button onClick={() => setQty(l.id, l.qty - 1)} aria-label="Remove one">−</button>
                        <span>{l.qty}</span>
                        <button onClick={() => setQty(l.id, l.qty + 1)} aria-label="Add one more">+</button>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="shop-total"><span>Total MRP</span><strong>{inr(totalMrp)}</strong></div>
                <input className="shop-name" value={custName} onChange={e => setCustName(e.target.value)} placeholder="Your name (optional)" />
                <button className="shop-wa" onClick={sendWhatsApp}>Send on WhatsApp</button>
                <button className="shop-linkbtn" onClick={() => setCart({})}>Clear my list</button>
              </>
            )}
          </section>
        </div>
  );

  if (detailId) {
    return (
      <div className="shop">
        <DetailView id={detailId} onClose={closeItem} onPick={setDetailId} qtyIn={i => cart[i]?.qty || 0} setQty={setQty} add={add} />
        {count > 0 && !cartOpen && (
          <button className="shop-float" onClick={() => setCartOpen(true)}>
            <span>{count} item{count > 1 ? 's' : ''} · {inr(totalMrp)}</span><strong>Review &amp; send</strong>
          </button>
        )}
        {cartOpen && cartSheet}
        {toast && <div className="shop-toast" role="status">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="shop">
      <header className="shop-head">
        <div className="shop-brandrow">
          <div>
            <div className="shop-store">{meta?.store.name || 'FirstCry Chowk, Lucknow'}</div>
            <div className="shop-tag">Baby &amp; kids store · see what is in stock</div>
          </div>
          <button className="shop-cartbtn" onClick={() => setCartOpen(true)} aria-label="Open my list">
            My list{count > 0 && <span className="shop-badge">{count}</span>}
          </button>
        </div>
        <div className="shop-search">
          <input value={qLive} onChange={e => setQLive(e.target.value)} placeholder="Search e.g. kurta, frock, shoes" aria-label="Search products" />
          {qLive && <button onClick={() => { setQLive(''); setQ(''); }} aria-label="Clear search">✕</button>}
        </div>
        {!locked && meta && (
          <nav className="shop-chips" aria-label="Categories">
            <button className={!category ? 'on' : ''} onClick={() => pickCategory('')}>All</button>
            {meta.categories.map(c => (
              <button key={c.name} className={category === c.name ? 'on' : ''} onClick={() => pickCategory(c.name)}>{c.name}</button>
            ))}
          </nav>
        )}
        {!locked && curCat && curCat.subs.length > 0 && (
          <nav className="shop-chips sub" aria-label="Sub categories">
            <button className={!sub ? 'on' : ''} onClick={() => pickSub('')}>All {curCat.name}</button>
            {curCat.subs.map(s => (
              <button key={s.name} className={sub === s.name ? 'on' : ''} onClick={() => pickSub(s.name)}>{s.name}</button>
            ))}
          </nav>
        )}
      </header>

      <main className="shop-main">
        <div className="shop-titlebar">
          <div>
            <h1>{heading}</h1>
            <div className="shop-count">{loading && !items.length ? 'Loading…' : `${total.toLocaleString('en-IN')} in stock`}</div>
          </div>
          <button className="shop-share" onClick={shareView}>Share this view</button>
        </div>

        <div className="shop-filters">
          <select value={age} onChange={e => setAge(e.target.value)} aria-label="Age group">
            <option value="">Age group: all</option>
            {(ages.length ? ages : meta?.ages || []).map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={brand} onChange={e => setBrand(e.target.value)} aria-label="Brand">
            <option value="">Brand: all</option>
            {brands.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={gender} onChange={e => setGender(e.target.value)} aria-label="For">
            <option value="">For: everyone</option>
            <option value="boy">Boys (incl. unisex)</option>
            <option value="girl">Girls (incl. unisex)</option>
            <option value="unisex">Unisex</option>
          </select>
          <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort">
            <option value="">Sort: A–Z</option>
            <option value="low">Price: low to high</option>
            <option value="high">Price: high to low</option>
          </select>
          {filtersActive && <button className="shop-clear" onClick={() => { setAge(''); setBrand(''); setGender(''); setQLive(''); setQ(''); }}>Clear</button>}
        </div>

        {err && <div className="shop-err">{err}</div>}
        {!err && !loading && items.length === 0 && <div className="shop-empty">Nothing in stock for this selection. Try another age group or brand.</div>}

        <div className="shop-grid">
          {items.map(it => {
            const inCart = cart[it.id]?.qty || 0;
            return (
              <article key={it.id} className="shop-card">
                <div className="shop-photo clickable" onClick={() => openItem(it.id)}><Thumb pid={it.pid} alt={it.name} /></div>
                <div className="shop-info">
                  {it.brand && <div className="shop-brand">{it.brand}</div>}
                  <h3 className="clickable" onClick={() => openItem(it.id)}>{it.name}</h3>
                  <div className="shop-meta">
                    {it.age && <span className="pill">{it.age}</span>}
                    {it.gender && <span className="pill alt">{it.gender}</span>}
                  </div>
                  <div className="shop-buy">
                    <div className="shop-mrp"><small>MRP</small> {inr(it.mrp)}</div>
                    {inCart === 0 ? (
                      <button className="shop-add" onClick={() => add(it)}>Add</button>
                    ) : (
                      <div className="shop-step">
                        <button onClick={() => setQty(it.id, inCart - 1)} aria-label="Remove one">−</button>
                        <span>{inCart}</span>
                        <button onClick={() => setQty(it.id, inCart + 1)} aria-label="Add one more">+</button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {items.length < total && (
          <div className="shop-more">
            <button onClick={loadMore} disabled={loading}>{loading ? 'Loading…' : `Show more (${(total - items.length).toLocaleString('en-IN')} left)`}</button>
          </div>
        )}
        <footer className="shop-foot">Prices shown are MRP. Stock changes through the day, so we will confirm on WhatsApp before you visit.</footer>
      </main>

      {count > 0 && !cartOpen && (
        <button className="shop-float" onClick={() => setCartOpen(true)}>
          <span>{count} item{count > 1 ? 's' : ''} · {inr(totalMrp)}</span><strong>Review &amp; send</strong>
        </button>
      )}

      {cartOpen && cartSheet}

      {toast && <div className="shop-toast" role="status">{toast}</div>}
    </div>
  );
}
