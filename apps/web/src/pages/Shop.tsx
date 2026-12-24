import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './shop.css';

type Item = { id: string; pid: string; name: string; brand: string; category: string; sub: string; age: string; gender: string; mrp: number };
type Cat = { name: string; count: number; subs: { name: string; count: number }[] };
type Meta = { store: { name: string; whatsapp: string }; categories: Cat[]; ages: string[] };
type CartLine = Item & { qty: number };
type Detail = Item & { description: string; variants: { id: string; pid: string; age: string; mrp: number }[] };

const PAGE = 48;
const CART_KEY = 'fc_shop_cart_v1';
const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');
const imgFull = (pid: string, l = 'a') => `https://cdn.fcglcdn.com/brainbees/images/products/438x531/${pid}${l}.webp`;
const imgThumb = (pid: string, l = 'a') => `https://cdn.fcglcdn.com/brainbees/images/products/219x265/${pid}${l}.webp`;
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];
const VIEW_NAMES = ['Front', 'Back', 'Detail', 'Detail 2', 'Detail 3', 'Detail 4'];

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url);
  const j = await r.json();
  if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load');
  return j.data as T;
}

function Hanger() {
  return (
    <svg className="hanger" viewBox="0 0 60 30" aria-hidden="true">
      <path d="M30 2c3.5 0 5.5 2.2 5.5 4.8 0 2.4-2 3.6-4 4.8-1 .6-1.5 1.4-1.5 2.4v1" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M30 15 4 26.5c-1.2.6-.8 2.5.6 2.5h50.8c1.4 0 1.8-1.9.6-2.5L30 15z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

function Photo({ pid, alt, big }: { pid: string; alt: string; big?: boolean }) {
  const [bad, setBad] = useState(false);
  if (!pid || bad) return <div className="noimg" aria-hidden>no photo</div>;
  return <img src={big ? imgFull(pid) : imgThumb(pid)} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />;
}

function DetailView({ id, order, onClose, onPick, qtyIn, setQty, add }: {
  id: string; order: string[]; onClose: () => void; onPick: (id: string) => void;
  qtyIn: (id: string) => number; setQty: (id: string, q: number) => void; add: (it: Item) => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState('');
  const [bad, setBad] = useState<Record<string, boolean>>({});
  const [cur, setCur] = useState('a');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setD(null); setErr(''); setBad({}); setCur('a'); setOpen(false);
    get<Detail>('/api/public/item/' + encodeURIComponent(id)).then(setD).catch(e => setErr(e.message));
  }, [id]);

  const pos = order.indexOf(id);
  const prev = pos > 0 ? order[pos - 1] : '';
  const next = pos >= 0 && pos < order.length - 1 ? order[pos + 1] : '';
  const letters = LETTERS.filter(l => !bad[l]);
  const q = d ? qtyIn(d.id) : 0;
  const lines = (d?.description || '').split('\n').map(x => x.trim()).filter(Boolean);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && prev) onPick(prev);
      else if (e.key === 'ArrowRight' && next) onPick(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prev, next, onClose, onPick]);

  return (
    <div className="pv" role="dialog" aria-label="Product">
      <button className="pv-close" onClick={onClose}>Close <span aria-hidden>×</span></button>
      {err && <div className="note err">{err}</div>}
      {!d && !err && <div className="note">Loading…</div>}
      {d && (
        <div className="pv-grid">
          <div className="pv-stage">
            <button className="pv-arrow l" disabled={!prev} onClick={() => prev && onPick(prev)} aria-label="Previous piece">‹</button>
            <div className="pv-hang">
              <Hanger />
              {bad[cur] ? <div className="noimg">no photo</div> :
                <img key={d.pid + cur} src={imgFull(d.pid, cur)} alt={d.name} referrerPolicy="no-referrer" onError={() => setBad(b => ({ ...b, [cur]: true }))} />}
            </div>
            <button className="pv-arrow r" disabled={!next} onClick={() => next && onPick(next)} aria-label="Next piece">›</button>
          </div>
          <div className="pv-info">
            <div className="eyebrow">{pos >= 0 ? `${pos + 1} / ${order.length}` : d.sub || d.category}{d.brand ? ` · ${d.brand}` : ''}</div>
            <h2>{d.name}</h2>
            <div className="pv-price">{inr(d.mrp)} <small>MRP, inclusive of all taxes</small></div>

            {letters.length > 1 && (
              <div className="tabs">
                {letters.map(l => (
                  <button key={l} className={cur === l ? 'on' : ''} onClick={() => setCur(l)}>{VIEW_NAMES[LETTERS.indexOf(l)]}</button>
                ))}
              </div>
            )}

            {d.variants.length > 0 && (
              <>
                <div className="label">Age / size{d.gender ? ` · ${d.gender}` : ''}</div>
                <div className="sizes">
                  {d.variants.map(v => (
                    <button key={v.id} className={v.id === d.id ? 'on' : ''} onClick={() => v.id !== d.id && onPick(v.id)}>
                      {v.age || 'Free'}{qtyIn(v.id) > 0 ? ' ✓' : ''}
                    </button>
                  ))}
                </div>
              </>
            )}

            {q === 0 ? <button className="btn-black" onClick={() => add(d)}>Add to my list</button> : (
              <div className="pv-qty">
                <button onClick={() => setQty(d.id, q - 1)} aria-label="Remove one">−</button>
                <span>{q} in your list</span>
                <button onClick={() => setQty(d.id, q + 1)} aria-label="Add one more">+</button>
              </div>
            )}

            <div className="pv-sub">
              <span>{d.sub}</span>
              <span>code {d.id}</span>
            </div>

            {lines.length > 0 && (
              <div className="pv-desc">
                <button className="linkish" onClick={() => setOpen(o => !o)}>{open ? 'Hide details −' : 'Product details +'}</button>
                {open && lines.map((l, i) => <p key={i}>{l}</p>)}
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
  const [searchOpen, setSearchOpen] = useState(!!params.get('q'));
  const [layout, setLayout] = useState<'rail' | 'grid'>('rail');

  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [brands, setBrands] = useState<string[]>([]);
  const [ages, setAges] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [toast, setToast] = useState('');
  const [detailId, setDetailId] = useState(params.get('item') || '');
  const pushed = useRef(false);

  const [cart, setCart] = useState<Record<string, CartLine>>(() => {
    try { return JSON.parse(localStorage.getItem(CART_KEY) || '{}'); } catch { return {}; }
  });
  const [cartOpen, setCartOpen] = useState(false);
  const [custName, setCustName] = useState(() => { try { return localStorage.getItem('fc_shop_name') || ''; } catch { return ''; } });
  const reqId = useRef(0);

  const openItem = (id: string) => {
    if (!detailId) { window.history.pushState(null, '', window.location.href); pushed.current = true; }
    setDetailId(id);
  };
  const closeItem = useCallback(() => {
    if (pushed.current) { pushed.current = false; window.history.back(); } else setDetailId('');
  }, []);
  useEffect(() => {
    const onPop = () => { pushed.current = false; setDetailId(new URLSearchParams(window.location.search).get('item') || ''); };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => { document.title = 'Shop · FirstCry Chowk Lucknow'; }, []);
  useEffect(() => { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* ignore */ } }, [cart]);
  useEffect(() => { try { localStorage.setItem('fc_shop_name', custName); } catch { /* ignore */ } }, [custName]);
  useEffect(() => { const t = setTimeout(() => setQ(qLive.trim()), 350); return () => clearTimeout(t); }, [qLive]);
  useEffect(() => { document.body.style.overflow = detailId || cartOpen ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [detailId, cartOpen]);

  useEffect(() => { get<Meta>('/api/public/meta').then(setMeta).catch(e => setErr(e.message)); }, []);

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
      .then(d => { if (id === reqId.current) { setItems(d.items); setTotal(d.total); setBrands(d.brands); setAges(d.ages); } })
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
    setCart(c => ({ ...c, [it.id]: { id: it.id, pid: it.pid, name: it.name, brand: it.brand, category: it.category, sub: it.sub, age: it.age, gender: it.gender, mrp: it.mrp, qty: (c[it.id]?.qty || 0) + 1 } }));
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

  const heading = sub || category || 'All pieces';
  const filtersActive = !!(age || brand || gender || q);

  const cartSheet = (
    <div className="sheet-wrap" onClick={() => setCartOpen(false)}>
      <section className="sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label="My list">
        <div className="sheet-head">
          <h2>My list</h2>
          <button onClick={() => setCartOpen(false)}>Close <span aria-hidden>×</span></button>
        </div>
        {lines.length === 0 ? <div className="note">Your list is empty. Open a piece and tap “Add to my list”.</div> : (
          <>
            <ul className="lines">
              {lines.map(l => (
                <li key={l.id}>
                  <div className="lthumb"><Photo pid={l.pid} alt="" /></div>
                  <div className="ltext">
                    <div className="n">{l.name}</div>
                    <div className="s">{l.age ? `${l.age} · ` : ''}{inr(l.mrp)}</div>
                  </div>
                  <div className="qty">
                    <button onClick={() => setQty(l.id, l.qty - 1)} aria-label="Remove one">−</button>
                    <span>{l.qty}</span>
                    <button onClick={() => setQty(l.id, l.qty + 1)} aria-label="Add one more">+</button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="total"><span>Total MRP</span><strong>{inr(totalMrp)}</strong></div>
            <input className="field" value={custName} onChange={e => setCustName(e.target.value)} placeholder="Your name (optional)" />
            <button className="btn-black wa" onClick={sendWhatsApp}>Send on WhatsApp</button>
            <button className="linkish center" onClick={() => setCart({})}>Clear my list</button>
          </>
        )}
      </section>
    </div>
  );

  const floatBar = count > 0 && !cartOpen && !detailId && (
    <button className="floatbar" onClick={() => setCartOpen(true)}>
      <span>{count} piece{count > 1 ? 's' : ''} · {inr(totalMrp)}</span><strong>Review &amp; send</strong>
    </button>
  );

  return (
    <div className="shop">
      <header className="top">
        <div className="top-row">
          <div className="word">{meta?.store.name || 'FirstCry Chowk, Lucknow'}</div>
          {!locked && meta && (
            <nav className="nav" aria-label="Categories">
              <button className={!category ? 'on' : ''} onClick={() => pickCategory('')}>All</button>
              {meta.categories.map(c => (
                <button key={c.name} className={category === c.name ? 'on' : ''} onClick={() => pickCategory(c.name)}>{c.name}</button>
              ))}
            </nav>
          )}
          <div className="tools">
            <button onClick={() => setSearchOpen(o => !o)}>Search</button>
            <button className="listbtn" onClick={() => setCartOpen(true)}>List{count > 0 && <span className="dot">{count}</span>}</button>
          </div>
        </div>
        {searchOpen && (
          <div className="search">
            <input autoFocus value={qLive} onChange={e => setQLive(e.target.value)} placeholder="Search kurta, frock, shoes…" aria-label="Search" />
            {qLive && <button onClick={() => { setQLive(''); setQ(''); }}>Clear</button>}
          </div>
        )}
      </header>

      <main className="stage">
        <div className="kicker">
          <span>{locked || !category ? 'Now in stock' : category}</span>
          <i />
          <span>{heading}</span>
        </div>

        {!locked && curCat && curCat.subs.length > 0 && (
          <nav className="subnav" aria-label="Sub categories">
            <button className={!sub ? 'on' : ''} onClick={() => pickSub('')}>All</button>
            {curCat.subs.map(s => (
              <button key={s.name} className={sub === s.name ? 'on' : ''} onClick={() => pickSub(s.name)}>{s.name}</button>
            ))}
          </nav>
        )}

        <div className="filters">
          <select value={age} onChange={e => setAge(e.target.value)} aria-label="Age group">
            <option value="">Age: all</option>
            {(ages.length ? ages : meta?.ages || []).map(a => <option key={a} value={a}>{a}</option>)}
          </select>
          <select value={brand} onChange={e => setBrand(e.target.value)} aria-label="Brand">
            <option value="">Brand: all</option>
            {brands.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={gender} onChange={e => setGender(e.target.value)} aria-label="For">
            <option value="">For: everyone</option>
            <option value="boy">Boys (+ unisex)</option>
            <option value="girl">Girls (+ unisex)</option>
            <option value="unisex">Unisex only</option>
          </select>
          <select value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort">
            <option value="">Sort: A–Z</option>
            <option value="low">Price: low to high</option>
            <option value="high">Price: high to low</option>
          </select>
          {filtersActive && <button className="linkish" onClick={() => { setAge(''); setBrand(''); setGender(''); setQLive(''); setQ(''); }}>Clear</button>}
        </div>

        {err && <div className="note err">{err}</div>}
        {!err && !loading && items.length === 0 && <div className="note">Nothing in stock for this selection. Try another age group or brand.</div>}

        {layout === 'rail' ? (
          <div className="rail" tabIndex={0} aria-label="Pieces">
            <div className="rail-in">
              {items.map(it => (
                <button key={it.id} className="piece" onClick={() => openItem(it.id)} aria-label={`${it.name}, ${inr(it.mrp)}`}>
                  <Hanger />
                  <span className="tag">{inr(it.mrp)}</span>
                  <span className="pic"><Photo pid={it.pid} alt={it.name} /></span>
                  <span className="cap">{it.name}</span>
                  <span className="capsub">{it.age}{it.age && it.brand ? ' · ' : ''}{it.brand}</span>
                </button>
              ))}
              {items.length < total && (
                <div className="railend">
                  <button onClick={loadMore} disabled={loading}>{loading ? 'Loading…' : `More (${(total - items.length).toLocaleString('en-IN')})`}</button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid">
              {items.map(it => (
                <button key={it.id} className="gcard" onClick={() => openItem(it.id)}>
                  <span className="pic"><Photo pid={it.pid} alt={it.name} /></span>
                  <span className="cap">{it.name}</span>
                  <span className="capsub">{it.age}{it.age && it.brand ? ' · ' : ''}{it.brand}</span>
                  <span className="gprice">{inr(it.mrp)}</span>
                </button>
              ))}
            </div>
            {items.length < total && (
              <div className="more"><button onClick={loadMore} disabled={loading}>{loading ? 'Loading…' : `Show more (${(total - items.length).toLocaleString('en-IN')} left)`}</button></div>
            )}
          </>
        )}

        <div className="bottombar">
          <div>
            <div className="bb-title">{heading}</div>
            <div className="bb-sub">{loading && !items.length ? 'Loading…' : `${total.toLocaleString('en-IN')} in stock · prices are MRP`}</div>
          </div>
          <div className="bb-actions">
            <button className="linkish" onClick={() => setLayout(l => (l === 'rail' ? 'grid' : 'rail'))}>{layout === 'rail' ? 'View as grid' : 'View on rail'}</button>
            <button className="linkish" onClick={shareView}>Share this view →</button>
          </div>
        </div>
        <p className="foot">Stock changes through the day, so we confirm on WhatsApp before you visit.</p>
      </main>

      {detailId && (
        <DetailView id={detailId} order={items.map(i => i.id)} onClose={closeItem} onPick={setDetailId}
          qtyIn={i => cart[i]?.qty || 0} setQty={setQty} add={add} />
      )}
      {floatBar}
      {cartOpen && cartSheet}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
