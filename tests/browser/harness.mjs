// Opens the real app in Chrome with a made-up server, so nothing here can touch real data.
// Needs playwright-core:  npm install --no-save playwright-core
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const root = new URL('../../', import.meta.url);
const types = { html: 'text/html', js: 'text/javascript', json: 'application/json', png: 'image/png', css: 'text/css', woff2: 'font/woff2' };

export async function serve() {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname.slice(1) || 'index.html';
    try {
      const body = await readFile(new URL(path, root));
      res.writeHead(200, { 'content-type': types[path.split('.').pop()] || 'application/octet-stream' }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(r => server.listen(0, r));
  return { url: `http://localhost:${server.address().port}/`, close: () => server.close() };
}

/* The made-up account server. Tests change `mode` to make uploads misbehave:
   'ok', 'fail' (refused), 'lost' (saved, but the reply never says so), 'hang' (no answer). */
export function fakeCloud() {
  return { mode: 'ok', user: { id: 'user-1', email: 'test@example.com' }, uploads: 0,
    tables: { ledgers: [], funance_inbox: [], funance_sms: [], funance_devices: [] } };
}
const same = (a, b) => a === b || (!isNaN(Date.parse(a)) && Date.parse(a) === Date.parse(b));
async function answer(cloud, q) {
  const rows = cloud.tables[q.table] ??= [];
  const hit = r => q.filters.every(([op, k, v]) => op === 'in' ? v.includes(r[k]) : same(r[k], v));
  const write = q.op !== 'select';
  // A test can step in: return an answer to use it, or undefined to carry on as normal.
  if (cloud.hook) { const r = await cloud.hook(q, rows); if (r !== undefined) return r; }
  if (cloud.mode === 'hang') return new Promise(() => {});
  if (write && cloud.mode === 'fail') return { data: null, error: { message: 'server refused' } };
  let out = [];
  if (q.op === 'select') out = rows.filter(hit);
  if (q.op === 'delete') { out = rows.filter(hit); cloud.tables[q.table] = rows.filter(r => !hit(r)); }
  if (q.op === 'update') { out = rows.filter(hit); out.forEach(r => Object.assign(r, q.body)); }
  if (q.op === 'insert' || q.op === 'upsert') for (const b of [q.body].flat()) {
    const old = q.op === 'upsert' && rows.find(r => r.user_id === b.user_id);
    if (q.table === 'ledgers' && !old && rows.some(r => r.user_id === b.user_id)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
    if (old) Object.assign(old, b); else rows.push(b); out.push(b);
  }
  if (write && q.table === 'ledgers' && out.length) cloud.uploads++;
  if (write && cloud.mode === 'lost') return { data: null, error: { message: 'Failed to fetch' } };
  if (q.single) return { data: out[0] ?? null, error: null };
  return { data: write && !q.returning ? null : out, error: null, count: out.length };
}
const FAKE_LIB = `window.supabase={createClient(){
  const q=(table)=>{const s={table,op:'select',filters:[],body:null};
    const p=new Proxy({},{get:(_,k)=>{
      if(k==='then'){const r=window.__cloud(s);return r.then.bind(r);}
      return (...a)=>{ if(['insert','update','upsert','delete'].includes(k)){s.op=k;s.body=a[0]??null;}
        else if(k==='select'){ if(s.op!=='select') s.returning=true; }
        else if(k==='eq'||k==='in') s.filters.push([k,...a]);
        else if(k==='single'||k==='maybeSingle') s.single=true;
        return p; }; }}); return p;};
  let cb=()=>{}, ses=window.__user?{user:window.__user}:JSON.parse(localStorage.getItem('__ses')||'null');
  // A password reset link signs in as linkUser, exactly when the real library would: at start-up, from the address.
  const link=window.__linkUser&&/access_token=.*type=recovery/.test(location.hash);
  if(link){ ses={user:window.__linkUser}; localStorage.setItem('__ses',JSON.stringify(ses)); location.hash=''; setTimeout(()=>cb('PASSWORD_RECOVERY',ses),5); }
  return { from:q, auth:{ onAuthStateChange(f){cb=f;setTimeout(()=>f('INITIAL_SESSION',ses),0);return{data:{subscription:{unsubscribe(){}}}};},
    async getSession(){return{data:{session:ses}};}, async getUser(){return{data:{user:ses&&ses.user}};},
    async signInWithPassword(){ if(window.__badPass) return{data:{},error:{status:400,message:'Invalid login credentials'}};ses={user:window.__user||{id:'user-1',email:'test@example.com'}};cb('SIGNED_IN',ses);return{data:{session:ses},error:null};},
    async signOut(o){(window.__signOuts??=[]).push(o&&o.scope||'global'); if(o&&o.scope==='others') return{error:null}; localStorage.removeItem('__ses'); ses=null;cb('SIGNED_OUT',null);return{error:null};},
    async resetPasswordForEmail(...a){window.__reset=a;return{data:{},error:window.__resetError||null};}, async updateUser(...a){window.__updated=a;return{data:{user:ses&&ses.user},error:null};} } };
}};`;

/* linkUser = who a reset link in `path` signs in as; patch = change the page's text before it loads.
   Open the app. ledger = what is on the phone; cloud = fakeCloud(), or leave out to be signed out. */
export async function openApp(browser, url, { ledger, sync, cloud, signedIn = !!cloud, path = '', context, linkUser, patch = html => html } = {}) {
  const ctx = context || await browser.newContext({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce', timezoneId: 'Asia/Colombo', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
  await page.exposeFunction('__cloud', q => cloud ? answer(cloud, q) : { data: null, error: { message: 'no server' } });
  await page.addInitScript(([l, s, u, link]) => {
    if (!sessionStorage.__seeded) { sessionStorage.__seeded = 1;
      if (l) localStorage.setItem('ledger_v7', l); if (s) localStorage.setItem('funance_sync', s); }
    window.__user = u; window.__linkUser = link;
  }, [ledger && JSON.stringify(ledger), sync && JSON.stringify(sync), signedIn ? cloud.user : null, linkUser]);
  await page.route(u => u.origin !== new URL(url).origin, r => /supabase-js/.test(r.request().url())
    ? r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: FAKE_LIB }) : r.abort());
  // Our stand-in library cannot match the real one's fingerprint, so drop that check in tests only.
  await page.route(u => u.origin === new URL(url).origin && /^\/(index\.html)?$/.test(u.pathname), async r => {
    const res = await r.fetch(); await r.fulfill({ response: res, body: patch((await res.text()).replace(/ integrity="[^"]*"/, '')) }); });
  await page.goto(url + path); await page.waitForTimeout(400);
  return page;
}
export const launch = () => chromium.launch({ channel: 'chrome' });
