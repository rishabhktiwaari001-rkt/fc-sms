// @ts-nocheck
/* Size Gap & Stock Cover engine. Self-contained: parses the FirstCry Secondary Stock and Sales (ASR) CSVs in the browser. */
import './sizegap.css';

let CACHE: any = null; // keeps uploaded data while you move between menu pages

const MARKUP = "<div class=\"wrap\">\n  <div class=\"head\">\n    <div>\n      <h1>Size Gap &amp; Stock Cover</h1>\n      <div class=\"sub\" id=\"subtitle\"></div>\n    </div>\n  </div>\n\n  <section class=\"panel\" aria-label=\"Data files\">\n    <header><h2>Data files</h2><span class=\"sub\">Upload a new stock report and a sales report (CSV) and everything below refreshes. Files are read in your browser and are not sent anywhere.</span></header>\n    <div class=\"data\" id=\"datapanel\"></div>\n  </section>\n\n  <section class=\"panel\" aria-label=\"Filters\">\n    <div class=\"filters\">\n      <div class=\"f\"><label for=\"f-store\">Store</label><select id=\"f-store\"></select></div>\n      <div class=\"f\"><label for=\"f-cat\">Category</label><select id=\"f-cat\"></select></div>\n      <div class=\"f\"><label for=\"f-sub\">Sub-category</label><select id=\"f-sub\"></select></div>\n      <div class=\"f\"><label for=\"f-gen\">Gender</label><select id=\"f-gen\"></select></div>\n      <div class=\"f\"><label for=\"f-brand\">Brand</label><select id=\"f-brand\"></select></div>\n      <div class=\"f\"><label for=\"f-size\">Size</label><select id=\"f-size\"></select></div>\n      <div class=\"f\"><label for=\"f-target\">Target cover (months)</label><input id=\"f-target\" type=\"number\" min=\"0.5\" max=\"12\" step=\"0.5\" value=\"3\"></div>\n      <div class=\"f\"><label for=\"f-basis\">Sales rate based on</label>\n        <select id=\"f-basis\"><option value=\"avg\">3-month average</option><option value=\"last\">Last month (Oct)</option></select></div>\n      <div class=\"f\"><label>&nbsp;</label><button class=\"btn\" id=\"f-reset\" type=\"button\">Reset filters</button></div>\n    </div>\n    <div class=\"scope\" id=\"scope\"></div>\n  </section>\n\n  <section class=\"kpis\" id=\"kpis\" aria-label=\"Key figures\"></section>\n\n  <nav class=\"tabs\" role=\"tablist\" id=\"tabs\">\n    <button role=\"tab\" data-tab=\"overview\">Overview</button>\n    <button role=\"tab\" data-tab=\"size-gap\">Size gap</button>\n    <button role=\"tab\" data-tab=\"stock-cover\">Stock cover</button>\n    <button role=\"tab\" data-tab=\"styles\">Styles</button>\n    <button role=\"tab\" data-tab=\"actions\">Actions</button>\n    <button role=\"tab\" data-tab=\"ageing\">Ageing &amp; ABC</button>\n  </nav>\n  <main id=\"view\" class=\"stack\"></main>\n  <div class=\"note\" id=\"foot\"></div>\n</div>\n<div id=\"sg-tip\" role=\"tooltip\"></div>";

export function mountSizeGap(root: HTMLElement): () => void {
  root.innerHTML = MARKUP;
const LISTENERS=[];
const LISTEN=(t,f,o)=>{document.addEventListener(t,f,o);LISTENERS.push([t,f,o]);};
let stores=[],cats=[],subs=[],genders=[],brands=[],sizes=[],F=[],SR=[],MONTHS=[],NM=3;
const AGE_LABELS=['0-90 days','91-180 days','181-365 days','Over 365 days'];
const ST={out:'Stockout',low:'Low',below:'Below target',ok:'Covered',over:'Overstock',dead:'No sales'};
const ST_ICON={out:'✕',low:'▼',below:'▽',ok:'✓',over:'▲',dead:'■'};
const ST_ORDER=['out','low','below','ok','over','dead'];
const st={store:-1,cat:-1,sub:-1,gen:-1,brand:-1,size:-1,target:3,basis:'avg',tab:'overview',
  hmMetric:'gap',hmRows:20,coverBy:'store',styleView:'fast',q:{},sort:{},limit:{}};
const $=id=>root.querySelector('#'+id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtN=n=>Math.round(n).toLocaleString('en-IN');
const fmtP=(x,d=1)=>(x*100).toFixed(d)+'%';
const money=v=>{const a=Math.abs(v);if(a>=1e7)return '₹'+(v/1e7).toFixed(2)+' Cr';if(a>=1e5)return '₹'+(v/1e5).toFixed(1)+' L';return '₹'+Math.round(v).toLocaleString('en-IN');};
const fmtC=v=>v==null?'–':(v===Infinity?'no sales':(v>=99?'99+':v.toFixed(1)));
const sz=i=>sizes[i].replace(/ - /g,'–');
const sgn=(x,d=1)=>{const t=Math.abs(x).toFixed(d);return (+t===0?'':(x>0?'+':'−'))+t;};

/* sub-category -> categories it appears under (for the dependent filter) */
let subCats=new Map();
function buildSubCats(){subCats=new Map();for(const r of F){let s=subCats.get(r[2]);if(!s){s=new Set();subCats.set(r[2],s);}s.add(r[1]);}}

function statusOf(su,rate){
  const T=st.target;
  if(su<=0&&rate<=0)return 'none';
  if(su<=0)return 'out';
  if(rate<=0)return 'dead';
  const c=su/rate;
  if(c<T/3)return 'low';
  if(c<T)return 'below';
  if(c<=2*T)return 'ok';
  return 'over';
}
function derive(c){
  c.sales=c.m.reduce((a,b)=>a+b,0);
  c.rate=st.basis==='avg'?Math.max(0,c.sales)/NM:Math.max(0,c.m[NM-1]);
  c.req=c.rate*st.target;
  const s=Math.max(0,c.su);
  c.short=Math.max(0,c.req-s);
  c.exc=Math.max(0,s-c.req);
  c.pStock=c.su>0?c.sv/c.su:0;
  c.pSale=c.sales>0?c.tv/c.sales:c.pStock;
  c.status=statusOf(c.su,c.rate);
}
/* planning cell = store x category x sub-category x gender x size (brands are summed) */
function buildCells(){
  const cells=new Map();
  for(const r of F){
    if(st.store>=0&&r[0]!==st.store)continue;
    if(st.cat>=0&&r[1]!==st.cat)continue;
    if(st.sub>=0&&r[2]!==st.sub)continue;
    if(st.gen>=0&&r[3]!==st.gen)continue;
    if(st.brand>=0&&r[4]!==st.brand)continue;
    if(st.size>=0&&r[5]!==st.size)continue;
    const k=(((r[1]*1024+r[2])*16+r[3])*64+r[5])*256+r[0];
    let c=cells.get(k);
    if(!c){c={store:r[0],cat:r[1],sub:r[2],gen:r[3],size:r[5],su:0,sv:0,a:[0,0,0,0],m:new Array(NM).fill(0),tv:0};cells.set(k,c);}
    c.su+=r[6];c.sv+=r[7];c.a[0]+=r[8];c.a[1]+=r[9];c.a[2]+=r[10];c.a[3]+=r[11];
    c.tv+=r[12];for(let j=0;j<NM;j++)c.m[j]+=r[13+j];
  }
  const out=[];
  for(const c of cells.values()){derive(c);if(c.status!=='none'||c.su>0||c.sales>0)out.push(c);}
  return out;
}
function newG(key,label){return {key,label,su:0,sv:0,sales:0,tv:0,rate:0,short:0,exc:0,excV:0,shortV:0,a:[0,0,0,0],m:new Array(NM).fill(0),n:0,out:0,agedDead:0,dead:0,deadV:0,byStatus:{}};}
function addG(g,c){
  g.su+=c.su;g.sv+=c.sv;g.sales+=c.sales;g.tv+=c.tv;g.rate+=c.rate;g.short+=c.short;g.exc+=c.exc;
  g.excV+=c.exc*c.pStock;g.shortV+=c.short*c.pSale;g.n++;
  for(let i=0;i<4;i++)g.a[i]+=c.a[i];for(let i=0;i<NM;i++)g.m[i]+=c.m[i];
  g.byStatus[c.status]=(g.byStatus[c.status]||0)+Math.max(0,c.su);
  if(c.status==='out')g.out++;
  if(c.status==='dead'){g.dead+=c.su;g.deadV+=c.sv;g.agedDead+=c.a[2]+c.a[3];}
}
function fin(g){
  g.cover=g.rate>0?Math.max(0,g.su)/g.rate:(g.su>0?Infinity:null);
  g.status=statusOf(g.su,g.rate);
  g.aged=g.su>0?(g.a[2]+g.a[3])/g.su:0;
  g.sellThru=(g.sales>0&&g.su+g.sales>0)?g.sales/(g.sales+Math.max(0,g.su)):0;
  return g;
}
function groupBy(cells,keyFn,labelFn){
  const m=new Map();
  for(const c of cells){const k=keyFn(c);let g=m.get(k);if(!g){g=newG(k,labelFn(k,c));m.set(k,g);}addG(g,c);}
  return [...m.values()].map(fin);
}
const DIMS={
  store:{name:'Store',key:c=>c.store,label:k=>stores[k]},
  cat:{name:'Category',key:c=>c.cat,label:k=>cats[k]},
  sub:{name:'Sub-category',key:c=>c.sub,label:k=>subs[k]},
  gen:{name:'Gender',key:c=>c.gen,label:k=>genders[k]},
  size:{name:'Size',key:c=>c.size,label:k=>sz(k)}
};
let CELLS=[],TOT=null;

/* ---------- small renderers ---------- */
function pill(s){const w=s==='below'?' warn':'';return `<span class="pill${w}"><i style="background:var(--st-${s})">${ST_ICON[s]}</i>${ST[s]}</span>`;}
function tipAttr(t){return ` data-tip="${esc(t)}"`;}
function covTip(g){return `${g.label}\nStock ${fmtN(g.su)} · Sales (${NM}M) ${fmtN(g.sales)}\nCover ${fmtC(g.cover)} months`;}
function hbars(items,max){
  const T=st.target;
  return `<div class="hb">`+items.map(g=>{
    const v=g.cover;
    const w=v==null?0:(v===Infinity?100:Math.min(100,v/max*100));
    const col=`var(--st-${g.status})`;
    return `<div class="row"${tipAttr(covTip(g))}><div class="lab">${esc(g.label)}</div>
      <div class="track"><div class="bar" style="width:${w}%;background:${col}"></div><div class="tick" style="left:${Math.min(100,T/max*100)}%"></div></div>
      <div class="val">${fmtC(v)}</div></div>`;}).join('')+`</div>`;
}
function statusLegend(){
  const T=st.target,f=x=>+x.toFixed(1);
  return `<div class="legend">
    <span><i style="background:var(--st-low)"></i>Low: under ${f(T/3)} mo</span>
    <span><i style="background:var(--st-below)"></i>Below target: ${f(T/3)} to ${f(T)} mo</span>
    <span><i style="background:var(--st-ok)"></i>Covered: ${f(T)} to ${f(2*T)} mo</span>
    <span><i style="background:var(--st-over)"></i>Overstock: over ${f(2*T)} mo</span>
    <span><i style="background:var(--st-dead)"></i>No sales in ${NM} months</span></div>`;
}
/* generic sortable table */
function table(id,cols,rows,opt={}){
  const so=st.sort[id]||opt.sort||{k:cols[0].k,d:1};
  const lim=st.limit[id]||opt.limit||100;
  const col=cols.find(c=>c.k===so.k)||cols[0];
  const val=r=>col.sv?col.sv(r):r[col.k];
  const sorted=rows.slice().sort((a,b)=>{const x=val(a),y=val(b);
    if(typeof x==='string'||typeof y==='string')return String(x).localeCompare(String(y))*so.d;
    const xx=x==null?-Infinity:x,yy=y==null?-Infinity:y;return (xx===yy?0:(xx<yy?-1:1))*so.d;});
  const shown=sorted.slice(0,lim);
  const head=cols.map(c=>`<th class="${c.num?'num':''}" data-t="${id}" data-k="${c.k}" aria-sort="${so.k===c.k?(so.d>0?'ascending':'descending'):'none'}">${c.label}</th>`).join('');
  const body=shown.map(r=>`<tr>`+cols.map(c=>`<td class="${c.num?'num':''}${c.wrap?' wrapc':''}">${c.f?c.f(r):esc(r[c.k])}</td>`).join('')+`</tr>`).join('');
  const more=sorted.length>lim?`<div class="more">Showing ${fmtN(lim)} of ${fmtN(sorted.length)} <button class="btn" data-more="${id}" type="button">Show 100 more</button></div>`:`<div class="more">${fmtN(sorted.length)} rows</div>`;
  return `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${body||`<tr><td colspan="${cols.length}" class="empty">No rows for this selection.</td></tr>`}</tbody></table></div>${more}`;
}
function coverCell(g){
  const T=st.target,max=T*3,v=g.cover;
  const w=v==null?0:(v===Infinity?100:Math.min(100,v/max*100));
  return `<span class="minibar"><b style="width:${w}%;background:var(--st-${g.status})"></b><u style="left:${T/max*100}%"></u></span>${fmtC(v)}`;
}
async function copyCSV(id,cols,rows){
  const q=v=>{v=String(v==null?'':v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v;};
  const text=[cols.map(c=>q(c.label)).join(',')].concat(rows.map(r=>cols.map(c=>q(c.csv?c.csv(r):r[c.k])).join(','))).join('\n');
  const box=$('csv-'+id);
  try{await navigator.clipboard.writeText(text);box.innerHTML=`<div class="note">Copied ${fmtN(rows.length)} rows. Paste into Excel or Sheets.</div>`;}
  catch(e){box.innerHTML=`<div class="note">Copy is blocked here. Select the text below and copy it.</div><textarea class="csv" readonly>${esc(text)}</textarea>`;box.querySelector('textarea').select();}
}

/* ---------- KPI strip ---------- */
function renderKPIs(){
  const g=TOT;
  if(!g){$('kpis').innerHTML='';return;}
  const T=st.target,cov=g.cover;
  const diff=cov==null||cov===Infinity||cov>=99?'':(cov>=T?`${((cov/T-1)*100).toFixed(0)}% above target`:`${((1-cov/T)*100).toFixed(0)}% below target`);
  const det=NM<=4?MONTHS.map((m,i)=>m+' '+fmtN(g.m[i])).join(' · '):'Latest month '+MONTHS[NM-1]+' '+fmtN(g.m[NM-1]);
  const items=[
    ['Stock on hand',fmtN(g.su)+' <small>units</small>',money(g.sv)+' at MRP'],
    ['Net sales, '+NM+' months',fmtN(g.sales)+' <small>units</small>',money(g.tv)+' at MRP, returns netted'],
    [st.basis==='avg'?'Avg monthly sales':'Last month sales',fmtN(g.rate)+' <small>units</small>',det],
    ['Stock cover',fmtC(cov)+' <small>months</small>',`Target ${T} months${diff?' · '+diff:''}`],
    ['Excess over target',fmtN(g.exc)+' <small>units</small>',`${money(g.excV)} · ${g.su>0?fmtP(g.exc/g.su,0):'0%'} of stock`],
    ['Shortage vs target',fmtN(g.short)+' <small>units</small>',`${money(g.shortV)} to buy or transfer in`],
    ['Stockouts',fmtN(g.out)+' <small>store-size lines</small>','Sold in last '+NM+' months, nothing in stock'],
    ['No-sales stock',fmtN(g.dead)+' <small>units</small>',`${money(g.deadV)} · ${fmtN(g.agedDead)} units over 180 days old`]
  ];
  $('kpis').innerHTML=items.map(i=>`<div class="kpi"><div class="l">${i[0]}</div><div class="v">${i[1]}</div><div class="d">${i[2]}</div></div>`).join('');
}

/* ---------- Overview ---------- */
function renderOverview(){
  const T=st.target;
  const byStore=groupBy(CELLS,DIMS.store.key,DIMS.store.label).sort((a,b)=>(b.cover===null?-1:b.cover)-(a.cover===null?-1:a.cover));
  const byCat=groupBy(CELLS,DIMS.cat.key,DIMS.cat.label).sort((a,b)=>b.su-a.su).slice(0,10);
  const mx=T*4; /* scale stops at 4x target so one outlier does not flatten the rest; labels still show the true value */
  const stk=TOT.su||1,st5=['low','below','ok','over','dead'];
  const sb=st5.map(s=>{const u=TOT.byStatus[s]||0;return `<span style="width:${u/stk*100}%;background:var(--st-${s})"${tipAttr(ST[s]+': '+fmtN(u)+' units ('+fmtP(u/stk)+' of stock)')}></span>`;}).join('');
  const sl=st5.map(s=>`<span><i style="background:var(--st-${s})"></i>${ST[s]} ${fmtN(TOT.byStatus[s]||0)} (${fmtP((TOT.byStatus[s]||0)/stk,0)})</span>`).join('');
  const mmax=Math.max(1,...TOT.m);
  const mn=MONTHS;
  const cols=TOT.m.map((v,i)=>`<div class="c"${tipAttr(mn[i]+': '+fmtN(v)+' units')}><b>${fmtN(v)}</b><div class="b" style="height:${Math.max(2,v/mmax*100)}%"></div><span>${mn[i].slice(0,3)}</span></div>`).join('');
  const bySize=groupBy(CELLS,DIMS.size.key,DIMS.size.label);
  const readings=keyReadings(byStore,bySize);
  return `
  <div class="grid2">
    <section class="panel"><header><h2>Stock cover by store</h2><span class="sub">Months of sales in stock. Dashed line is the ${T}-month target; bars stop at ${T*4} months.</span></header>
      ${hbars(byStore,mx)}${statusLegend()}</section>
    <section class="panel"><header><h2>Key readings</h2><span class="sub">Updates with the filters</span></header>
      <ul class="read">${readings}</ul></section>
  </div>
  <div class="grid2">
    <section class="panel"><header><h2>Stock cover by category</h2><span class="sub">Ten largest categories by stock</span></header>${hbars(byCat,mx)}</section>
    <div class="stack">
      <section class="panel"><header><h2>Where the stock sits</h2><span class="sub">Share of stock units by cover status</span></header>
        <div class="sbar">${sb}</div><div class="legend">${sl}</div>
        <div class="note" style="margin-top:8px">Stockouts have no stock, so they are counted separately: ${fmtN(TOT.out)} store-size lines sold in the last ${NM} months and have none left.</div></section>
      <section class="panel"><header><h2>Monthly net sales</h2><span class="sub">Units, returns netted</span></header><div class="cols">${cols}</div></section>
    </div>
  </div>`;
}
function keyReadings(byStore,bySize){
  const T=st.target,out=[];
  if(TOT.cover!=null&&TOT.cover!==Infinity){
    out.push(`Stock covers <b>${TOT.cover.toFixed(1)} months</b> of sales against a ${T}-month target. ${TOT.exc>TOT.short?`There is more excess (<b>${fmtN(TOT.exc)}</b> units) than shortage (${fmtN(TOT.short)} units), so the problem is mix more than volume.`:`Shortage (<b>${fmtN(TOT.short)}</b> units) outweighs excess (${fmtN(TOT.exc)} units).`}`);
  }
  const sh=bySize.filter(g=>g.short>0).sort((a,b)=>b.short-a.short).slice(0,3);
  if(sh.length)out.push(`Most short on size: ${sh.map(g=>`<b>${esc(g.label)}</b> (${fmtN(g.short)} units)`).join(', ')}.`);
  const ex=bySize.filter(g=>g.exc>0).sort((a,b)=>b.exc-a.exc).slice(0,3);
  if(ex.length)out.push(`Most excess by size: ${ex.map(g=>`<b>${esc(g.label)}</b> (${fmtN(g.exc)} units)`).join(', ')}.`);
  const sc=byStore.filter(g=>g.cover!=null&&g.cover!==Infinity);
  if(sc.length>1){const lo=sc[sc.length-1],hi=sc[0];out.push(`Highest store cover is <b>${esc(hi.label)}</b> at ${fmtC(hi.cover)} months; lowest is <b>${esc(lo.label)}</b> at ${fmtC(lo.cover)} months.`);}
  if(TOT.dead>0)out.push(`<b>${fmtN(TOT.dead)}</b> units (${money(TOT.deadV)}) have not sold at all in ${NM} months.`);
  return out.map(x=>`<li>${x}</li>`).join('')||'<li>No data for this selection.</li>';
}

/* ---------- Size gap ---------- */
function sizeRows(){
  const g=groupBy(CELLS,DIMS.size.key,DIMS.size.label).sort((a,b)=>a.key-b.key);
  const ts=g.reduce((s,x)=>s+Math.max(0,x.su),0)||1, tl=g.reduce((s,x)=>s+Math.max(0,x.sales),0)||1;
  for(const x of g){x.stockSh=Math.max(0,x.su)/ts;x.saleSh=Math.max(0,x.sales)/tl;x.gap=(x.saleSh-x.stockSh)*100;}
  return g;
}
function sizeChart(rows){
  const n=rows.length;if(!n)return '<div class="empty">No data.</div>';
  const W=Math.max(620,n*58+70),H=320,ml=44,mr=10,mt=14,mb=64;
  const mx=Math.max(...rows.map(r=>Math.max(r.stockSh,r.saleSh)));
  const step=mx>.3?.1:mx>.15?.05:.025,top=Math.ceil(mx/step)*step||step;
  const pw=W-ml-mr,ph=H-mt-mb,band=pw/n,bw=Math.min(18,band*.32);
  const y=v=>mt+ph-(v/top)*ph;
  let s=`<svg viewBox="0 0 ${W} ${H}" width="100%" style="min-width:${W}px" role="img" aria-label="Sales share versus stock share by size">`;
  for(let v=0;v<=top+1e-9;v+=step){s+=`<line x1="${ml}" x2="${W-mr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${ml-6}" y="${y(v)+4}" text-anchor="end" font-size="11" fill="var(--axis-label)">${(v*100).toFixed(step<.05?1:0)}%</text>`;}
  s+=`<line x1="${ml}" x2="${W-mr}" y1="${y(0)}" y2="${y(0)}" stroke="var(--axis)"/>`;
  rows.forEach((r,i)=>{
    const cx=ml+band*i+band/2;
    const tip=`${r.label}\nStock ${fmtN(r.su)} (${fmtP(r.stockSh)} of stock)\nSales ${NM}M ${fmtN(r.sales)} (${fmtP(r.saleSh)} of sales)\nGap ${sgn(r.gap)} pp · cover ${fmtC(r.cover)} mo`;
    s+=`<g${tipAttr(tip)}><rect x="${cx-band/2}" y="${mt}" width="${band}" height="${ph}" fill="transparent"/>
      <rect x="${cx-bw-1}" y="${y(r.stockSh)}" width="${bw}" height="${Math.max(0,y(0)-y(r.stockSh))}" rx="3" fill="var(--s1)"/>
      <rect x="${cx+1}" y="${y(r.saleSh)}" width="${bw}" height="${Math.max(0,y(0)-y(r.saleSh))}" rx="3" fill="var(--s2)"/>
      <text x="${cx}" y="${H-mb+14}" font-size="11" fill="var(--axis-label)" text-anchor="end" transform="rotate(-35 ${cx} ${H-mb+14})">${esc(sz(r.key))}</text></g>`;
  });
  return s+`</svg>`;
}
function heatmap(){
  const T=st.target;
  const bySub=groupBy(CELLS,c=>c.sub,k=>subs[k]).sort((a,b)=>(Math.max(0,b.su)+Math.max(0,b.sales))-(Math.max(0,a.su)+Math.max(0,a.sales))).slice(0,st.hmRows);
  const inScope=new Set(CELLS.filter(c=>c.su>0||c.sales>0).map(c=>c.size));
  const cols=[...inScope].sort((a,b)=>a-b);
  if(!bySub.length||!cols.length)return '<div class="empty">No data.</div>';
  const subSet=new Set(bySub.map(g=>g.key));
  const cellMap=new Map();
  for(const c of CELLS){if(!subSet.has(c.sub))continue;const k=c.sub*64+c.size;let o=cellMap.get(k);if(!o){o={su:0,sales:0,rate:0};cellMap.set(k,o);}o.su+=Math.max(0,c.su);o.sales+=Math.max(0,c.sales);o.rate+=c.rate;}
  let html=`<div class="hm" style="grid-template-columns:minmax(150px,max-content) repeat(${cols.length},minmax(50px,1fr))"><div class="c h r"></div>`+cols.map(z=>`<div class="c h">${esc(sz(z))}</div>`).join('');
  for(const g of bySub){
    html+=`<div class="c r">${esc(g.label)}<small>${fmtN(g.su)} stk</small></div>`;
    const ts=Math.max(1,g.su),tl=Math.max(1,g.sales);
    for(const z of cols){
      const o=cellMap.get(g.key*64+z);
      if(!o||(o.su<=0&&o.sales<=0)){html+=`<div class="c">·</div>`;continue;}
      const ss=o.su/ts,ls=o.sales/tl,gap=(ls-ss)*100;
      const cov=o.rate>0?o.su/o.rate:(o.su>0?Infinity:null);
      const tip=`${g.label} · ${sz(z)}\nStock ${fmtN(o.su)} (${fmtP(ss)} of this sub-category)\nSales ${NM}M ${fmtN(o.sales)} (${fmtP(ls)})\nGap ${sgn(gap)} pp · cover ${fmtC(cov)} mo`;
      let t,pole,label;
      if(st.hmMetric==='gap'){const v=Math.max(-1,Math.min(1,gap/15));pole=v>=0?'var(--neg)':'var(--pos)';t=Math.abs(v);label=Math.abs(gap)<.5?'0':sgn(gap,0);}
      else{ if(cov===null){html+=`<div class="c">·</div>`;continue;}
        const lr=cov===Infinity?2:Math.log2(Math.max(cov,.05)/T);const v=Math.max(-2,Math.min(2,lr))/2;
        pole=v<=0?'var(--neg)':'var(--pos)';t=Math.abs(v);label=fmtC(cov);}
      html+=`<div class="c x${t>.6?' hi':''}" style="--t:${t.toFixed(2)};--pole:${pole}"${tipAttr(tip)}>${label}</div>`;
    }
  }
  return html+`</div>`;
}
function renderSize(){
  const rows=sizeRows();
  const cols=[
    {k:'key',label:'Size',f:r=>esc(r.label),sv:r=>r.key,csv:r=>r.label},
    {k:'su',label:'Stock',num:1,f:r=>fmtN(r.su)},
    {k:'stockSh',label:'Stock share',num:1,f:r=>fmtP(r.stockSh)},
    {k:'sales',label:'Sales '+NM+'M',num:1,f:r=>fmtN(r.sales)},
    {k:'saleSh',label:'Sales share',num:1,f:r=>fmtP(r.saleSh)},
    {k:'gap',label:'Gap (pp)',num:1,f:r=>`<b>${sgn(r.gap)}</b>`,csv:r=>r.gap.toFixed(1)},
    {k:'cover',label:'Cover (mo)',num:1,f:r=>coverCell(r),sv:r=>r.cover===Infinity?1e9:r.cover,csv:r=>fmtC(r.cover)},
    {k:'status',label:'Availability',f:r=>r.status==='none'?'':pill(r.status),csv:r=>ST[r.status]||''},
    {k:'short',label:'Shortage',num:1,f:r=>fmtN(r.short)},
    {k:'exc',label:'Excess',num:1,f:r=>fmtN(r.exc)}
  ];
  const lowCount=rows.filter(r=>r.status==='low'||r.status==='out').length;
  return `
  <section class="panel"><header><h2>Sales share vs stock share by size</h2><span class="sub">A size is under-stocked when its share of sales is above its share of stock.</span></header>
    <div class="tw" style="border:0">${sizeChart(rows)}</div>
    <div class="legend"><span><i style="background:var(--s1)"></i>Stock share</span><span><i style="background:var(--s2)"></i>Sales share (${NM} months)</span></div></section>
  <section class="panel"><header><h2>Size gap and availability</h2><span class="sub">${lowCount?`${lowCount} size${lowCount>1?'s':''} with low availability or stockout. `:''}Gap = sales share minus stock share, in percentage points. Positive means under-stocked.</span></header>
    ${table('size',cols,rows,{sort:{k:'key',d:1},limit:40})}</section>
  <section class="panel"><header><h2>Size curve by sub-category</h2><span class="sub">Where each size is out of line within its own sub-category.</span></header>
    <div class="tools">
      <div class="seg" role="group" aria-label="Heatmap measure"><button type="button" data-hm="gap" aria-pressed="${st.hmMetric==='gap'}">Share gap (pp)</button><button type="button" data-hm="cover" aria-pressed="${st.hmMetric==='cover'}">Cover (months)</button></div>
      <div class="f" style="flex-direction:row;align-items:center;gap:8px"><label for="hm-rows">Rows</label><select id="hm-rows" style="width:auto"><option>10</option><option>20</option><option>30</option><option>50</option></select></div>
    </div>
    <div class="tw" style="padding:8px">${heatmap()}</div>
    <div class="hmleg"><span>${st.hmMetric==='gap'?'Under-stocked':'Short of target'}</span><span class="grad"></span><span>${st.hmMetric==='gap'?'Over-stocked':'Overstocked'}</span>
      <span style="margin-left:8px">${st.hmMetric==='gap'?'Numbers are percentage-point gaps within each row. Red: sells more than its stock share. Blue: holds more than it sells.':'Numbers are months of cover. Red is below target, blue above, grey at target.'}</span></div></section>`;
}

/* ---------- Stock cover ---------- */
function renderCover(){
  const T=st.target;
  let dims=Object.assign({},DIMS);
  let groups;
  if(st.coverBy==='brand'){
    // brand needs the raw rows
    const m=new Map();
    for(const r of F){
      if(st.store>=0&&r[0]!==st.store)continue;if(st.cat>=0&&r[1]!==st.cat)continue;if(st.sub>=0&&r[2]!==st.sub)continue;
      if(st.gen>=0&&r[3]!==st.gen)continue;if(st.brand>=0&&r[4]!==st.brand)continue;if(st.size>=0&&r[5]!==st.size)continue;
      const k=((((r[4]*256+r[0])*1024+r[2])*16+r[3])*64)+r[5];
      let c=m.get(k);if(!c){c={brand:r[4],store:r[0],cat:r[1],sub:r[2],gen:r[3],size:r[5],su:0,sv:0,a:[0,0,0,0],m:new Array(NM).fill(0),tv:0};m.set(k,c);}
      c.su+=r[6];c.sv+=r[7];c.a[0]+=r[8];c.a[1]+=r[9];c.a[2]+=r[10];c.a[3]+=r[11];c.tv+=r[12];for(let j=0;j<NM;j++)c.m[j]+=r[13+j];
    }
    const bc=[...m.values()];bc.forEach(derive);
    groups=groupBy(bc,c=>c.brand,k=>brands[k]);
  } else {
    const d=DIMS[st.coverBy];groups=groupBy(CELLS,d.key,d.label);
  }
  const q=(st.q.cover||'').toLowerCase();
  if(q)groups=groups.filter(g=>g.label.toLowerCase().includes(q));
  const nameCols={store:'Store',cat:'Category',sub:'Sub-category',gen:'Gender',brand:'Brand',size:'Size'};
  const cols=[
    {k:'label',label:nameCols[st.coverBy],f:r=>esc(r.label),csv:r=>r.label},
    {k:'su',label:'Stock units',num:1,f:r=>fmtN(r.su)},
    {k:'sv',label:'Stock value',num:1,f:r=>money(r.sv),csv:r=>Math.round(r.sv)},
    {k:'sales',label:'Sales '+NM+'M',num:1,f:r=>fmtN(r.sales)},
    {k:'rate',label:'Per month',num:1,f:r=>fmtN(r.rate),csv:r=>Math.round(r.rate)},
    {k:'cover',label:'Cover (months)',num:1,f:r=>coverCell(r),sv:r=>r.cover==null?-1:(r.cover===Infinity?1e9:r.cover),csv:r=>fmtC(r.cover)},
    {k:'status',label:'Status',f:r=>r.status==='none'?'':pill(r.status),csv:r=>ST[r.status]||''},
    {k:'exc',label:'Excess units',num:1,f:r=>fmtN(r.exc)},
    {k:'short',label:'Shortage units',num:1,f:r=>fmtN(r.short)},
    {k:'aged',label:'Over 180 days',num:1,f:r=>fmtP(r.aged,0),csv:r=>(r.aged*100).toFixed(0)+'%'}
  ];
  const by=Object.entries(nameCols).map(([k,v])=>`<button type="button" data-by="${k}" aria-pressed="${st.coverBy===k}">${v}</button>`).join('');
  return `<section class="panel"><header><h2>Stock cover</h2><span class="sub">Cover = stock units ÷ monthly sales rate. Target ${T} months. Excess and shortage are worked out per store, sub-category, gender and size, then added up, so they do not cancel each other.</span></header>
    <div class="tools"><div class="seg" role="group" aria-label="Group by">${by}</div>
      <input type="search" id="q-cover" placeholder="Search ${nameCols[st.coverBy].toLowerCase()}" value="${esc(st.q.cover||'')}" aria-label="Search">
      <button class="btn" type="button" data-copy="cover">Copy as CSV</button></div>
    ${table('cover',cols,groups,{sort:{k:'su',d:-1},limit:50})}<div id="csv-cover"></div>${statusLegend()}</section>`;
}

/* ---------- Styles ---------- */
function styleRows(){
  const T=st.target;
  const rows=[];
  for(const r of SR){
    if(st.cat>=0&&r[4]!==st.cat)continue;if(st.sub>=0&&r[2]!==st.sub)continue;
    if(st.gen>=0&&r[3]!==st.gen)continue;if(st.brand>=0&&r[1]!==st.brand)continue;
    const mm=r.slice(10);const sales=mm.reduce((a,b)=>a+b,0);
    const o={name:r[0],brand:brands[r[1]],sub:subs[r[2]],gen:genders[r[3]],su:r[5],sv:r[6],aged:r[7],m:mm,sales,tv:r[8],stores:r[9]};
    o.rate=st.basis==='avg'?Math.max(0,sales)/NM:Math.max(0,mm[NM-1]);
    o.status=statusOf(o.su,o.rate);
    if(o.status==='none')continue;
    o.cover=o.rate>0?Math.max(0,o.su)/o.rate:(o.su>0?Infinity:null);
    o.exc=Math.max(0,o.su-o.rate*T);o.pStock=o.su>0?o.sv/o.su:0;o.excV=o.exc*o.pStock;
    o.short=Math.max(0,o.rate*T-o.su);o.shortV=o.short*(o.sales>0?o.tv/o.sales:0);
    rows.push(o);
  }
  // ABC on sales value
  const sold=rows.filter(r=>r.tv>0).sort((a,b)=>b.tv-a.tv);
  const tot=sold.reduce((s,r)=>s+r.tv,0)||1;let cum=0;
  for(const r of sold){cum+=r.tv;r.abc=(cum-r.tv)/tot<.8?'A':((cum-r.tv)/tot<.95?'B':'C');}
  for(const r of rows)if(!r.abc)r.abc='–';
  return rows;
}
function renderStyles(){
  const all=styleRows();
  const views={
    fast:{n:'Fast sellers, low cover',f:r=>r.sales>0&&r.cover!=null&&r.cover<st.target,s:{k:'sales',d:-1},d:'Selling and covering less than the target. Sorted by '+NM+'-month sales.'},
    out:{n:'Stockouts',f:r=>r.status==='out',s:{k:'sales',d:-1},d:'Sold in the last '+NM+' months, nothing in stock now.'},
    over:{n:'Overstock',f:r=>r.status==='over',s:{k:'excV',d:-1},d:'More than twice the target cover. Sorted by value of excess.'},
    dead:{n:'No sales',f:r=>r.status==='dead',s:{k:'sv',d:-1},d:'Stock with no net sales in '+NM+' months. Sorted by stock value.'},
    all:{n:'All styles',f:()=>true,s:{k:'sales',d:-1},d:'Every style in the selection.'}
  };
  const v=views[st.styleView];
  const q=(st.q.styles||'').toLowerCase();
  const rows=all.filter(v.f).filter(r=>!q||r.name.toLowerCase().includes(q)||r.brand.toLowerCase().includes(q));
  const cols=[
    {k:'name',label:'Style',wrap:1,f:r=>esc(r.name),csv:r=>r.name},
    {k:'brand',label:'Brand',f:r=>esc(r.brand)},
    {k:'sub',label:'Sub-category',f:r=>esc(r.sub)},
    {k:'abc',label:'ABC',f:r=>r.abc},
    {k:'su',label:'Stock',num:1,f:r=>fmtN(r.su)},
    {k:'sales',label:'Sales '+NM+'M',num:1,f:r=>fmtN(r.sales)},
    {k:'cover',label:'Cover (mo)',num:1,f:r=>coverCell(r),sv:r=>r.cover==null?-1:(r.cover===Infinity?1e9:r.cover),csv:r=>fmtC(r.cover)},
    {k:'status',label:'Status',f:r=>pill(r.status),csv:r=>ST[r.status]},
    {k:'short',label:'Shortage',num:1,f:r=>fmtN(Math.ceil(r.short))},
    {k:'exc',label:'Excess',num:1,f:r=>fmtN(r.exc)},
    {k:'excV',label:'Excess value',num:1,f:r=>money(r.excV),csv:r=>Math.round(r.excV)},
    {k:'sv',label:'Stock value',num:1,f:r=>money(r.sv),csv:r=>Math.round(r.sv)},
    {k:'stores',label:'Stores',num:1,f:r=>r.stores}
  ];
  const btns=Object.entries(views).map(([k,x])=>{const n=all.filter(x.f).length;return `<button type="button" data-sv="${k}" aria-pressed="${st.styleView===k}">${x.n} (${fmtN(n)})</button>`;}).join('');
  return `<section class="panel"><header><h2>Styles</h2><span class="sub">${v.d} Style level covers all stores; the store filter does not apply here. ABC: A styles make the first 80% of sales value, B the next 15%, C the rest.</span></header>
    <div class="tools"><div class="seg" role="group" aria-label="Style view">${btns}</div>
      <input type="search" id="q-styles" placeholder="Search style or brand" value="${esc(st.q.styles||'')}" aria-label="Search styles">
      <button class="btn" type="button" data-copy="styles">Copy as CSV</button></div>
    ${table('styles',cols,rows,{sort:v.s,limit:100})}<div id="csv-styles"></div></section>`;
}

/* ---------- Actions: transfers and purchases ---------- */
function plan(){
  const m=new Map();
  for(const c of CELLS){const k=c.sub*1000+c.gen*100+c.size;let a=m.get(k);if(!a){a=[];m.set(k,a);}a.push(c);}
  const moves=[],buys=[];
  for(const [k,arr] of m){
    const don=arr.filter(c=>c.exc>=2).map(c=>({c,left:Math.floor(c.exc)})).sort((a,b)=>b.left-a.left);
    const rec=arr.filter(c=>c.short>0&&c.sales>0).map(c=>({c,need:Math.ceil(c.short)})).sort((a,b)=>b.need-a.need);
    for(const r of rec){
      for(const d of don){
        if(r.need<=0)break;if(d.left<=0||d.c.store===r.c.store)continue;
        const q=Math.min(d.left,r.need);if(q<1)continue;
        d.left-=q;r.need-=q;
        moves.push({sub:subs[r.c.sub],gen:genders[r.c.gen],size:sz(r.c.size),from:stores[d.c.store],to:stores[r.c.store],qty:q,val:q*d.c.pStock,
          fromCov:d.c.rate>0?d.c.su/d.c.rate:Infinity,toCov:r.c.rate>0?r.c.su/r.c.rate:0});
      }
    }
    const need=rec.reduce((s,r)=>s+r.need,0);
    if(need>0){
      let su=0,sales=0,tv=0,out=0;for(const c of arr){su+=c.su;sales+=c.sales;tv+=c.tv;}
      for(const r of rec)if(r.c.status==='out')out++;
      const p=sales>0?tv/sales:0;
      buys.push({sub:subs[arr[0].sub],gen:genders[arr[0].gen],size:sz(arr[0].size),need,val:need*p,su,sales,out,stores:rec.filter(r=>r.need>0).length});
    }
  }
  return {moves,buys};
}
function renderActions(){
  const {moves,buys}=plan();
  const mu=moves.reduce((s,x)=>s+x.qty,0),mv=moves.reduce((s,x)=>s+x.val,0);
  const bu=buys.reduce((s,x)=>s+x.need,0),bv=buys.reduce((s,x)=>s+x.val,0);
  const single=st.store>=0;
  const mcols=[
    {k:'sub',label:'Sub-category',f:r=>esc(r.sub)},{k:'gen',label:'Gender',f:r=>esc(r.gen)},{k:'size',label:'Size',f:r=>esc(r.size)},
    {k:'from',label:'Move from',f:r=>esc(r.from)},{k:'fromCov',label:'Their cover',num:1,f:r=>fmtC(r.fromCov),sv:r=>r.fromCov===Infinity?1e9:r.fromCov,csv:r=>fmtC(r.fromCov)},
    {k:'to',label:'Move to',f:r=>esc(r.to)},{k:'toCov',label:'Their cover',num:1,f:r=>fmtC(r.toCov),csv:r=>fmtC(r.toCov)},
    {k:'qty',label:'Units',num:1,f:r=>`<b>${fmtN(r.qty)}</b>`},{k:'val',label:'Value (MRP)',num:1,f:r=>money(r.val),csv:r=>Math.round(r.val)}
  ];
  const bcols=[
    {k:'sub',label:'Sub-category',f:r=>esc(r.sub)},{k:'gen',label:'Gender',f:r=>esc(r.gen)},{k:'size',label:'Size',f:r=>esc(r.size)},
    {k:'need',label:'Units to buy',num:1,f:r=>`<b>${fmtN(r.need)}</b>`},{k:'val',label:'Value (MRP)',num:1,f:r=>money(r.val),csv:r=>Math.round(r.val)},
    {k:'su',label:'Stock now',num:1,f:r=>fmtN(r.su)},{k:'sales',label:'Sales '+NM+'M',num:1,f:r=>fmtN(r.sales)},
    {k:'stores',label:'Stores short',num:1,f:r=>r.stores},{k:'out',label:'Stockouts',num:1,f:r=>r.out}
  ];
  return `
  <section class="kpis three">
    <div class="kpi"><div class="l">Move between stores</div><div class="v">${fmtN(mu)} <small>units</small></div><div class="d">${money(mv)} · ${fmtN(moves.length)} moves</div></div>
    <div class="kpi"><div class="l">Buy after transfers</div><div class="v">${fmtN(bu)} <small>units</small></div><div class="d">${money(bv)} to reach ${st.target} months</div></div>
    <div class="kpi"><div class="l">Shortage covered by transfers</div><div class="v">${TOT.short>0?fmtP(Math.min(1,mu/Math.ceil(TOT.short)),0):'0%'}</div><div class="d">Before any new purchase</div></div>
  </section>
  <section class="panel"><header><h2>Store-to-store transfers</h2><span class="sub">Stores above ${st.target} months of cover send stock to stores below it, for the same sub-category, gender and size. Moves under 1 unit are skipped.</span></header>
    ${single?`<div class="note" style="margin-bottom:10px">A single store is selected, so no transfers can be shown. Set Store to All stores.</div>`:''}
    <div class="tools"><button class="btn" type="button" data-copy="moves">Copy as CSV</button></div>
    ${table('moves',mcols,moves,{sort:{k:'val',d:-1},limit:100})}<div id="csv-moves"></div></section>
  <section class="panel"><header><h2>Purchase need</h2><span class="sub">Shortage left after transfers, by sub-category, gender and size, priced at average selling MRP. Only lines with sales in the last ${NM} months.</span></header>
    <div class="tools"><button class="btn" type="button" data-copy="buys">Copy as CSV</button></div>
    ${table('buys',bcols,buys,{sort:{k:'val',d:-1},limit:100})}<div id="csv-buys"></div></section>`;
}
let LAST_PLAN=null;

/* ---------- Ageing and ABC ---------- */
function renderAgeing(){
  const g=groupBy(CELLS,DIMS.store.key,DIMS.store.label).sort((a,b)=>b.su-a.su);
  const mx=Math.max(1,...g.map(x=>Math.max(0,x.su)));
  const bars=g.map(x=>{
    const segs=x.a.map((u,i)=>`<span style="width:${Math.max(0,u)/mx*100}%;background:var(--age${i+1})"${tipAttr(x.label+'\n'+AGE_LABELS[i]+': '+fmtN(u)+' units ('+fmtP(x.su>0?u/x.su:0,0)+')')}></span>`).join('');
    return `<div class="row"><div class="lab">${esc(x.label)}</div><div class="sbar" style="height:16px">${segs}</div><div class="val">${fmtN(x.su)}</div></div>`;
  }).join('');
  const leg=AGE_LABELS.map((l,i)=>`<span><i style="background:var(--age${i+1})"></i>${l}</span>`).join('');
  const cols=[
    {k:'label',label:'Store',f:r=>esc(r.label)},{k:'su',label:'Stock',num:1,f:r=>fmtN(r.su)},
    ...AGE_LABELS.map((l,i)=>({k:'a'+i,label:l,num:1,f:r=>fmtP(r.su>0?r.a[i]/r.su:0,0),sv:r=>r.su>0?r.a[i]/r.su:0})),
    {k:'aged',label:'Over 180 days',num:1,f:r=>`<b>${fmtP(r.aged,0)}</b>`},
    {k:'agedDead',label:'Over 180 days, no sales',num:1,f:r=>fmtN(r.agedDead)},
    {k:'cover',label:'Cover (mo)',num:1,f:r=>coverCell(r),sv:r=>r.cover==null?-1:(r.cover===Infinity?1e9:r.cover)}
  ];
  // ABC
  const rows=styleRows();
  const cls={A:{n:0,su:0,sales:0,tv:0,sv:0,rate:0},B:{n:0,su:0,sales:0,tv:0,sv:0,rate:0},C:{n:0,su:0,sales:0,tv:0,sv:0,rate:0},'–':{n:0,su:0,sales:0,tv:0,sv:0,rate:0}};
  for(const r of rows){const c=cls[r.abc];c.n++;c.su+=r.su;c.sv+=r.sv;c.sales+=Math.max(0,r.sales);c.tv+=Math.max(0,r.tv);c.rate+=r.rate;}
  const tt=Object.values(cls).reduce((s,c)=>s+c.tv,0)||1,ts=Object.values(cls).reduce((s,c)=>s+c.su,0)||1;
  const abcRows=['A','B','C','–'].map(k=>{const c=cls[k];const cov=c.rate>0?c.su/c.rate:(c.su>0?Infinity:null);return {k,label:k==='–'?'No sales':'Class '+k,n:c.n,su:c.su,shS:c.su/ts,shT:c.tv/tt,cover:cov,status:statusOf(c.su,c.rate),sv:c.sv};});
  const acols=[
    {k:'label',label:'Class',f:r=>esc(r.label)},{k:'n',label:'Styles',num:1,f:r=>fmtN(r.n)},
    {k:'shT',label:'Share of sales value',num:1,f:r=>fmtP(r.shT,0)},{k:'shS',label:'Share of stock units',num:1,f:r=>fmtP(r.shS,0)},
    {k:'su',label:'Stock',num:1,f:r=>fmtN(r.su)},{k:'sv',label:'Stock value',num:1,f:r=>money(r.sv)},
    {k:'cover',label:'Cover (mo)',num:1,f:r=>coverCell(r),sv:r=>r.cover==null?-1:(r.cover===Infinity?1e9:r.cover)},{k:'status',label:'Status',f:r=>pill(r.status)}
  ];
  return `
  <section class="panel"><header><h2>Stock age by store</h2><span class="sub">Stock units by how long they have been in the system.</span></header>
    <div class="hb">${bars.replace(/class="row"/g,'class="row"')}</div><div class="legend">${leg}</div></section>
  <section class="panel"><header><h2>Ageing detail</h2><span class="sub">Old stock that is also not selling is the first place to look for markdowns.</span></header>${table('age',cols,g,{sort:{k:'su',d:-1},limit:20})}</section>
  <section class="panel"><header><h2>ABC classes</h2><span class="sub">Styles ranked by sales value in the last ${NM} months. Style level covers all stores; the store and size filters do not apply here.</span></header>${table('abc',acols,abcRows,{sort:{k:'k',d:1},limit:10})}
    <div class="note" style="margin-top:8px">If class A cover is below target while class C holds a large share of stock, buying is going to the wrong styles.</div></section>`;
}

/* ---------- shell ---------- */
function fillSelect(el,items,allLabel,sel){
  el.innerHTML=`<option value="-1">${allLabel}</option>`+items.map(([v,l])=>`<option value="${v}">${esc(l)}</option>`).join('');
  el.value=String(sel);
}
function syncFilters(){
  fillSelect($('f-store'),stores.map((s,i)=>[i,s]),'All stores',st.store);
  fillSelect($('f-cat'),cats.map((s,i)=>[i,s]),'All categories',st.cat);
  const subItems=subs.map((s,i)=>[i,s]).filter(([i])=>st.cat<0||(subCats.get(i)&&subCats.get(i).has(st.cat)));
  if(st.sub>=0&&!subItems.some(([i])=>i===st.sub))st.sub=-1;
  fillSelect($('f-sub'),subItems,'All sub-categories',st.sub);
  fillSelect($('f-gen'),genders.map((s,i)=>[i,s]),'All genders',st.gen);
  fillSelect($('f-brand'),brands.map((s,i)=>[i,s]),'All brands',st.brand);
  fillSelect($('f-size'),sizes.map((s,i)=>[i,sz(i)]),'All sizes',st.size);
  $('f-target').value=st.target;$('f-basis').value=st.basis;
}
function render(){
  CELLS=buildCells();
  TOT=CELLS.length?fin(CELLS.reduce((g,c)=>{addG(g,c);return g;},newG('all','All'))):null;
  const parts=[];
  const lab=(i,arr,n)=>i>=0?arr[i]:n;
  $('scope').textContent=`Showing: ${lab(st.store,stores,'all stores')} · ${lab(st.cat,cats,'all categories')} · ${lab(st.sub,subs,'all sub-categories')} · ${lab(st.gen,genders,'all genders')} · ${lab(st.brand,brands,'all brands')} · ${st.size>=0?sz(st.size):'all sizes'}. Target ${st.target} months, sales rate on ${st.basis==='avg'?'the '+NM+'-month average':'last month'}.`;
  renderKPIs();
  root.querySelectorAll('#tabs button').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.tab===st.tab)));
  const v=$('view');
  if(!TOT&&st.tab!=='styles'){v.innerHTML='<div class="panel empty">No stock or sales for this selection. Try widening the filters.</div>';return;}
  switch(st.tab){
    case 'overview':v.innerHTML=renderOverview();break;
    case 'size-gap':v.innerHTML=renderSize();break;
    case 'stock-cover':v.innerHTML=renderCover();break;
    case 'styles':v.innerHTML=renderStyles();break;
    case 'actions':v.innerHTML=renderActions();break;
    case 'ageing':v.innerHTML=renderAgeing();break;
  }
  const hr=$('hm-rows');if(hr)hr.value=String(st.hmRows);
  $('foot').textContent='Stock units come from TotalMRP ÷ MRP, because the stock file has no quantity column. Sales are net of returns. Excess is stock above target cover; shortage is the stock missing to reach it. Values are at MRP.';
}
/* events */
function bindFilter(id,key){$(id).addEventListener('change',e=>{st[key]=+e.target.value;if(key==='cat')st.sub=-1;st.limit={};syncFilters();render();});}
bindFilter('f-store','store');bindFilter('f-cat','cat');bindFilter('f-sub','sub');bindFilter('f-gen','gen');bindFilter('f-brand','brand');bindFilter('f-size','size');
$('f-target').addEventListener('change',e=>{let v=parseFloat(e.target.value);if(!(v>0))v=3;st.target=Math.min(12,Math.max(.5,v));e.target.value=st.target;render();});
$('f-basis').addEventListener('change',e=>{st.basis=e.target.value;render();});
$('f-reset').addEventListener('click',()=>{Object.assign(st,{store:-1,cat:-1,sub:-1,gen:-1,brand:-1,size:-1,target:3,basis:'avg',limit:{},q:{}});syncFilters();render();});
function setTab(t){st.tab=t;render();}
$('tabs').addEventListener('click',e=>{const b=e.target.closest('button[data-tab]');if(b)setTab(b.dataset.tab);});
const COPY={};
$('view').addEventListener('click',e=>{
  const th=e.target.closest('th[data-t]');
  if(th){const id=th.dataset.t,k=th.dataset.k,cur=st.sort[id];st.sort[id]={k,d:cur&&cur.k===k?-cur.d:(k==='label'||k==='name'||k==='key'||k==='sub'?1:-1)};render();return;}
  const mb=e.target.closest('[data-more]');if(mb){const id=mb.dataset.more;st.limit[id]=(st.limit[id]||100)+100;render();return;}
  const hm=e.target.closest('[data-hm]');if(hm){st.hmMetric=hm.dataset.hm;render();return;}
  const by=e.target.closest('[data-by]');if(by){st.coverBy=by.dataset.by;st.sort.cover=null;st.q.cover='';render();return;}
  const sv=e.target.closest('[data-sv]');if(sv){st.styleView=sv.dataset.sv;st.sort.styles=null;render();return;}
  const cp=e.target.closest('[data-copy]');
  if(cp){const id=cp.dataset.copy;const c=COPY[id];if(c)copyCSV(id,c.cols,c.rows);}
});
$('view').addEventListener('change',e=>{if(e.target.id==='hm-rows'){st.hmRows=+e.target.value;render();}});
$('view').addEventListener('input',e=>{
  if(e.target.id==='q-cover'||e.target.id==='q-styles'){
    const k=e.target.id==='q-cover'?'cover':'styles';st.q[k]=e.target.value;const pos=e.target.selectionStart;render();
    const el=$(e.target.id);if(el){el.focus();el.setSelectionRange(pos,pos);}
  }});
/* tooltip */
const tip=$('sg-tip');
function place(x,y){const w=tip.offsetWidth,h=tip.offsetHeight;let l=x+14,t=y+14;if(l+w>innerWidth-8)l=x-w-14;if(t+h>innerHeight-8)t=y-h-14;tip.style.left=Math.max(8,l)+'px';tip.style.top=Math.max(8,t)+'px';}
LISTEN('pointerover',e=>{const t=e.target.closest&&e.target.closest('[data-tip]');if(t){tip.textContent=t.getAttribute('data-tip');tip.style.display='block';place(e.clientX,e.clientY);}});
LISTEN('pointermove',e=>{if(tip.style.display==='block')place(e.clientX,e.clientY);});
LISTEN('pointerout',e=>{const t=e.target.closest&&e.target.closest('[data-tip]');if(t&&!(e.relatedTarget&&t.contains(e.relatedTarget)))tip.style.display='none';});
LISTEN('scroll',()=>{tip.style.display='none';},true);


/* ---------- data layer: CSV upload and aggregation ---------- */
const EXCL=new Set(['consumables','free sample category','marketing collaterals','scrap material','giftcertificate']);
const SIZE_ORDER=['Preemie','NewBorn','0M - 3M','3M - 6M','6M - 9M','9M - 12M','12M - 18M','18M - 24M','2Y - 3Y','3Y - 4Y','4Y - 5Y','5Y - 6Y','6Y - 7Y','7Y - 8Y','8Y - 9Y','9Y - 10Y','10Y - 11Y','11Y - 12Y','12Y +','No Size'];
const MON=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const SEP='\u0001';
const norm=s=>String(s==null?'':s).toLowerCase().replace(/[^a-z0-9]/g,'');
const num=v=>{const x=parseFloat(String(v==null?'':v).replace(/,/g,''));return isFinite(x)?x:0;};
const pad2=n=>String(n).padStart(2,'0');
const isoOf=d=>d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate());
const fmtD=iso=>{if(!iso)return '–';const d=new Date(iso+'T00:00:00');return isNaN(d)?'–':d.toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'});};
const fmtDT=d=>d?d.toLocaleString('en-IN',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'Not uploaded yet';
function guessDate(name){
  let m=name.match(/(\d{1,2})[_.\-](\d{1,2})[_.\-](\d{4})/);
  if(m&&+m[2]>=1&&+m[2]<=12&&+m[1]>=1&&+m[1]<=31)return m[3]+'-'+pad2(m[2])+'-'+pad2(m[1]);
  m=name.match(/(\d{4})[_.\-](\d{1,2})[_.\-](\d{1,2})/);
  if(m&&+m[2]>=1&&+m[2]<=12&&+m[3]>=1&&+m[3]<=31)return m[1]+'-'+pad2(m[2])+'-'+pad2(m[3]);
  return isoOf(new Date());
}
function parseCSV(text){
  /* a quote only opens a quoted field at the start of a field; a quote in the middle of an unquoted field (like 12" doll) is plain text */
  if(text.charCodeAt(0)===0xFEFF)text=text.slice(1);
  const rows=[],n=text.length;let row=[],f='',q=false,fs=true,i=0;
  while(i<n){
    const ch=text.charCodeAt(i);
    if(q){
      if(ch===34){if(text.charCodeAt(i+1)===34){f+='"';i+=2;}else{q=false;i++;}continue;}
      let j=text.indexOf('"',i);if(j<0)j=n;f+=text.slice(i,j);i=j;continue;
    }
    if(ch===34){if(fs){q=true;fs=false;i++;}else{f+='"';i++;}continue;}
    if(ch===44){row.push(f);f='';fs=true;i++;continue;}
    if(ch===10||ch===13){if(ch===13&&text.charCodeAt(i+1)===10)i++;row.push(f);f='';fs=true;i++;if(!(row.length===1&&row[0]===''))rows.push(row);row=[];continue;}
    let j=i;while(j<n){const c=text.charCodeAt(j);if(c===44||c===10||c===13||c===34)break;j++;}
    f+=text.slice(i,j);i=j;fs=false;
  }
  if(f!==''||row.length){row.push(f);rows.push(row);}
  return rows;
}
function headerIndex(rows,need,label){
  const h={};rows[0].forEach((c,i)=>{h[norm(c)]=i;});
  const miss=need.filter(k=>!(k in h));
  if(miss.length)throw new Error('This does not look like the '+label+'. Missing column'+(miss.length>1?'s':'')+': '+miss.join(', ')+'.');
  return h;
}
function ingestStock(rows){
  const h=headerIndex(rows,['city','categoryname','subcategoryname','brandname','mrp','totalmrp','afssize','productname'],'stock report');
  const g=(r,k)=>(k in h?(r[h[k]]||''):'').trim();
  const map=new Map(),style=new Map();let used=0,excluded=0;
  for(let i=1;i<rows.length;i++){
    const r=rows[i];const cat=g(r,'categoryname');
    if(EXCL.has(cat.toLowerCase())){excluded++;continue;}
    const mrp=num(r[h.mrp]),tot=num(r[h.totalmrp]);
    const qty=mrp>0?Math.max(1,Math.round(tot/mrp)):1;
    const age=('productage' in h)?num(r[h.productage]):0;
    const ab=age<=90?0:age<=180?1:age<=365?2:3;
    const k=[g(r,'city')||'Unknown',cat||'Unknown',g(r,'subcategoryname')||'Unknown',g(r,'gender')||'NA',g(r,'brandname')||'Unknown',g(r,'afssize')||'No Size'];
    const key=k.join(SEP);
    let o=map.get(key);if(!o){o={k,su:0,sv:0,a:[0,0,0,0]};map.set(key,o);}
    o.su+=qty;o.sv+=tot;o.a[ab]+=qty;
    const nm=g(r,'productname')||'(unnamed)';
    let s=style.get(nm);if(!s){s={brand:k[4],sub:k[2],gen:k[3],cat:k[1],su:0,sv:0,aged:0,st:new Set()};style.set(nm,s);}
    s.su+=qty;s.sv+=tot;if(ab>=2)s.aged+=qty;s.st.add(k[0]);used++;
  }
  for(const s of style.values()){s.stN=s.st.size;delete s.st;}
  if(!map.size)throw new Error('No merchandise rows found in the stock report.');
  return {map,style,used,excluded,total:rows.length-1};
}
function orderMonths(set){
  const arr=[...set].filter(x=>x!=='');
  const idx=arr.map(l=>MON.indexOf(l.toLowerCase().slice(0,3)));
  if(arr.length&&idx.every(i=>i>=0)){
    const have=new Set(idx);let start=Math.min(...idx);
    for(const i of idx){if(!have.has((i+11)%12)){start=i;break;}}
    const pairs=arr.map((l,j)=>({l,i:idx[j]})).sort((a,b)=>((a.i-start+12)%12)-((b.i-start+12)%12));
    return {labels:pairs.map(p=>p.l),short:pairs.map(p=>p.l.slice(0,3).replace(/^./,c=>c.toUpperCase()))};
  }
  arr.sort();return {labels:arr,short:arr.slice()};
}
function dedupeMonths(rows,h){
  /* some exports repeat a month's bills under a second month label (same bills, same dates). Keep one copy, under the label that matches the bill date. */
  const mi=h.month,bd=('billdate' in h)?h.billdate:-1;
  /* identify a bill line by its own fields; ignore descriptive attribute columns, which can differ between copies */
  const idc=['billnumber','productid','billtimestamp','billdate','qty','mrp','totalafterdiscount','poitemid','afssize'].filter(k=>k in h).map(k=>h[k]);
  if(idc.length<4)return {rows,dropped:0};
  const groups=new Map();
  for(let i=1;i<rows.length;i++){
    const r=rows[i];const lab=(r[mi]||'').trim();
    const key=idc.map(j=>r[j]).join('\u0002');
    let g=groups.get(key);if(!g){g=new Map();groups.set(key,g);}
    let a=g.get(lab);if(!a){a=[];g.set(lab,a);}a.push(i);
  }
  const drop=new Set();
  for(const g of groups.values()){
    if(g.size<2)continue;
    const labs=[...g.keys()];let keep=labs[0];
    if(bd>=0){
      const m=String(rows[g.get(labs[0])[0]][bd]||'').trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      if(m){const mon=MON[+m[2]-1];const hit=labs.find(l=>l.toLowerCase().slice(0,3)===mon);if(hit)keep=hit;}
    }
    for(const l of labs)if(l!==keep)for(const i of g.get(l))drop.add(i);
  }
  if(!drop.size)return {rows,dropped:0};
  return {rows:[rows[0]].concat(rows.slice(1).filter((_,i)=>!drop.has(i+1))),dropped:drop.size};
}
function ingestSales(rows0){
  const h0=headerIndex(rows0,['month','city','categoryname','subcategoryname','brandname','mrp','qty','afssize','productname'],'sales report');
  const dd=dedupeMonths(rows0,h0);const rows=dd.rows;const h=h0;
  const g=(r,k)=>(k in h?(r[h[k]]||''):'').trim();
  const mset=new Set();for(let i=1;i<rows.length;i++)mset.add(g(rows[i],'month'));
  const om=orderMonths(mset);const mi=new Map(om.labels.map((l,i)=>[l,i]));const N=om.labels.length;
  if(!N)throw new Error('The month column in the sales report is empty.');
  if(N>12)throw new Error('The sales report has '+N+' different month values; expected 12 or fewer.');
  const map=new Map(),style=new Map();let used=0,excluded=0;
  for(let i=1;i<rows.length;i++){
    const r=rows[i];const cat=g(r,'categoryname');
    if(EXCL.has(cat.toLowerCase())){excluded++;continue;}
    const j=mi.get(g(r,'month'));if(j===undefined)continue;
    const qty=num(r[h.qty]);const val=Math.abs(num(r[h.mrp]))*qty;
    const k=[g(r,'city')||'Unknown',cat||'Unknown',g(r,'subcategoryname')||'Unknown',g(r,'gender')||'NA',g(r,'brandname')||'Unknown',g(r,'afssize')||'No Size'];
    const key=k.join(SEP);
    let o=map.get(key);if(!o){o={k,m:new Array(N).fill(0),tv:0};map.set(key,o);}
    o.m[j]+=qty;o.tv+=val;
    const nm=g(r,'productname')||'(unnamed)';
    let s=style.get(nm);if(!s){s={brand:k[4],sub:k[2],gen:k[3],cat:k[1],m:new Array(N).fill(0),tv:0};style.set(nm,s);}
    s.m[j]+=qty;s.tv+=val;used++;
  }
  if(!map.size)throw new Error('No merchandise rows found in the sales report.');
  return {map,style,used,excluded,dupes:dd.dropped,total:rows0.length-1,short:om.short};
}
let PARTS={stock:null,sales:null};
const FILES={stock:null,sales:null};
const MSG={stock:null,sales:null};
function compose(){
  const sp=PARTS.stock,lp=PARTS.sales;
  MONTHS=lp.short.slice();NM=Math.max(1,MONTHS.length);
  const S={s:new Set(),c:new Set(),u:new Set(),g:new Set(),b:new Set(),z:new Set()};
  const add=k=>{S.s.add(k[0]);S.c.add(k[1]);S.u.add(k[2]);S.g.add(k[3]);S.b.add(k[4]);S.z.add(k[5]);};
  for(const o of sp.map.values())add(o.k);for(const o of lp.map.values())add(o.k);
  const srt=a=>[...a].sort((x,y)=>x.localeCompare(y,undefined,{sensitivity:'base'}));
  stores=srt(S.s);cats=srt(S.c);subs=srt(S.u);genders=srt(S.g);brands=srt(S.b);
  sizes=SIZE_ORDER.filter(x=>S.z.has(x)&&x!=='No Size').concat(srt([...S.z].filter(x=>!SIZE_ORDER.includes(x))),S.z.has('No Size')?['No Size']:[]);
  const ix=a=>new Map(a.map((v,i)=>[v,i]));
  const sI=ix(stores),cI=ix(cats),uI=ix(subs),gI=ix(genders),bI=ix(brands),zI=ix(sizes);
  const zeros=()=>new Array(NM).fill(0);
  F=[];
  for(const key of new Set([...sp.map.keys(),...lp.map.keys()])){
    const a=sp.map.get(key),b=lp.map.get(key),k=(a||b).k;
    const row=[sI.get(k[0]),cI.get(k[1]),uI.get(k[2]),gI.get(k[3]),bI.get(k[4]),zI.get(k[5]),a?a.su:0,a?Math.round(a.sv):0,a?a.a[0]:0,a?a.a[1]:0,a?a.a[2]:0,a?a.a[3]:0,b?Math.round(b.tv):0];
    const mm=b?b.m:zeros();for(let j=0;j<NM;j++)row.push(mm[j]||0);
    F.push(row);
  }
  SR=[];
  for(const nm of new Set([...sp.style.keys(),...lp.style.keys()])){
    const a=sp.style.get(nm),b=lp.style.get(nm),at=a||b;
    const row=[nm,bI.get(at.brand),uI.get(at.sub),gI.get(at.gen),cI.get(at.cat),a?a.su:0,a?Math.round(a.sv):0,a?a.aged:0,b?Math.round(b.tv):0,a?a.stN:0];
    const mm=b?b.m:zeros();for(let j=0;j<NM;j++)row.push(mm[j]||0);
    SR.push(row);
  }
  buildSubCats();
}
function monthsText(){return NM>1?MONTHS[0]+' to '+MONTHS[NM-1]:MONTHS[0]||'';}
function renderSubtitle(){
  if(!FILES.stock||!FILES.sales)return;
  $('subtitle').textContent=`Stock as of ${fmtD(FILES.stock.asOf)}. Sales file dated ${fmtD(FILES.sales.asOf)}, covering ${monthsText()} (${NM} month${NM>1?'s':''}). ${stores.length} stores. Merchandise only; carry bags, hangers, samples and other store supplies are excluded.`;
}
function panelCard(kind){
  const f=FILES[kind]||{name:'No file chosen yet',uploaded:null,asOf:isoOf(new Date()),none:true},isS=kind==='stock';
  const hint=isS?'Needs City, ProductName, CategoryName, SubCategoryName, BrandName, MRP, TotalMRP and AFS Size. Gender and ProductAge are used when present.'
                :'Needs month, City, ProductName, CategoryName, SubCategoryName, BrandName, MRP, Qty and AFS Size. Gender is used when present.';
  let info;
  if(f.uploaded){
    info=`${fmtN(f.used)} merchandise rows used out of ${fmtN(f.rows)}${f.excluded?` (${fmtN(f.excluded)} store-supply rows left out)`:''}.`;
    if(!isS)info+=` Months found: ${PARTS.sales&&PARTS.sales.short?PARTS.sales.short.join(', '):''}.`+(f.dupes?` ${fmtN(f.dupes)} repeated rows (the same bills listed under another month) were ignored.`:'');
  } else info=f.none?'Choose the CSV exported from the FirstCry portal.':'Loaded.';
  const m=MSG[kind];
  return `<div class="up" data-kind="${kind}">
    <div><h3>${isS?'Stock report':'Sales report'}</h3><div class="hint">${hint}</div></div>
    <div class="upr"><label class="btn primary" for="file-${kind}">Choose CSV file</label><input class="vh" id="file-${kind}" type="file" accept=".csv,text/csv"><span class="sub">or drop it here</span></div>
    <div class="upi"><b>${esc(f.name)}</b><br><span class="sub">${esc(info)}</span></div>
    <div class="upd">
      <div class="u"><span>Uploaded</span>${esc(fmtDT(f.uploaded))}</div>
      <div class="f"><label for="asof-${kind}">${isS?'Stock as of':'Sales file date'}</label><input type="date" id="asof-${kind}" value="${f.asOf}"></div>
    </div>
    <div class="msg${m&&m.err?' err':m&&m.busy?' busy':''}" id="msg-${kind}" role="status">${m?esc(m.text):''}</div></div>`;
}
function renderPanel(){$('datapanel').innerHTML=panelCard('stock')+panelCard('sales');}
function setMsg(kind,text,mode){MSG[kind]=text?{text,err:mode==='err',busy:mode==='busy'}:null;const el=$('msg-'+kind);if(el){el.textContent=text||'';el.className='msg'+(mode==='err'?' err':mode==='busy'?' busy':'');}}
function setData(){
  Object.assign(st,{store:-1,cat:-1,sub:-1,gen:-1,brand:-1,size:-1,sort:{},limit:{},q:{}});
  $('f-basis').innerHTML=`<option value="avg">${NM}-month average</option><option value="last">Last month (${esc(MONTHS[NM-1]||'')})</option>`;
  $('f-basis').value=st.basis;
  syncFilters();renderSubtitle();renderPanel();render();
}
async function handleFile(kind,file){
  if(!file)return;
  setMsg(kind,'Reading '+file.name+'…','busy');
  await new Promise(r=>setTimeout(r,40));
  try{
    const rows=parseCSV(await file.text());
    if(rows.length<2)throw new Error('The file has no data rows.');
    const part=kind==='stock'?ingestStock(rows):ingestSales(rows);
    PARTS[kind]=part;
    FILES[kind]={name:file.name,uploaded:new Date(),asOf:guessDate(file.name),rows:part.total,used:part.used,excluded:part.excluded,dupes:part.dupes||0};
    MSG[kind]=null;
    CACHE={PARTS,FILES};
    if(PARTS.stock&&PARTS.sales){compose();setData();setMsg(kind,'Loaded. Dashboard refreshed.','');}
    else{renderPanel();setMsg(kind,'Loaded. Now upload the '+(kind==='stock'?'sales':'stock')+' report to see the analysis.','');}
  }catch(e){setMsg(kind,e&&e.message?e.message:'Could not read this file.','err');}
}
$('datapanel').addEventListener('change',e=>{
  const id=e.target.id||'';
  if(id.startsWith('file-')){handleFile(id.slice(5),e.target.files[0]);e.target.value='';}
  else if(id.startsWith('asof-')){const k=id.slice(5);if(e.target.value){FILES[k].asOf=e.target.value;renderSubtitle();}}
});
$('datapanel').addEventListener('dragover',e=>{const u=e.target.closest('.up');if(u){e.preventDefault();u.classList.add('drag');}});
$('datapanel').addEventListener('dragleave',e=>{const u=e.target.closest('.up');if(u)u.classList.remove('drag');});
$('datapanel').addEventListener('drop',e=>{const u=e.target.closest('.up');if(u){e.preventDefault();u.classList.remove('drag');handleFile(u.dataset.kind,e.dataTransfer.files[0]);}});
const EMPTY='<div class="panel empty">Upload both reports above (the stock report and the sales report) to see the analysis.</div>';
function initData(){
  if(CACHE){PARTS=CACHE.PARTS;Object.assign(FILES,CACHE.FILES);}
  else PARTS={stock:null,sales:null};
  if(PARTS.stock&&PARTS.sales){compose();setData();}
  else{renderPanel();$('view').innerHTML=EMPTY;$('kpis').innerHTML='';$('scope').textContent='';syncFilters();}
}

/* make the copy-CSV data available: wrap render so each table registers its source rows */
const _table=table;
table=function(id,cols,rows,opt){COPY[id]={cols,rows};return _table(id,cols,rows,opt);};
initData();
initData();
return ()=>{for(const [t,f,o] of LISTENERS)document.removeEventListener(t,f,o);};
}
