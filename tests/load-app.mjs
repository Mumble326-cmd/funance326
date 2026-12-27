// Loads the real code out of index.html so the tests check what ships, not a copy of it.
// There is no browser here. `stub` stands in for the page: it accepts any call and does nothing.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

process.env.TZ = 'Asia/Colombo';   // the same clock everywhere, so a test can't pass here and fail on GitHub

export const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? function* () {} : k === 'length' ? 0 : k === 'then' ? undefined : (t[k] ??= stub()),
  set: (t, k, v) => { t[k] = v; return true; },
  apply: () => stub(),
  construct: () => stub(),
});

export function loadApp() {
  const main = [...read('index.html').matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const saved = new Map();
  const store = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: k => saved.delete(k) };
  const ctx = vm.createContext({
    document: stub(), navigator: {}, location: { hash: '', search: '', origin: '', pathname: '/' },
    localStorage: store, sessionStorage: store, addEventListener() {}, matchMedia: () => ({ matches: true, addEventListener() {} }),
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0,
    fetch: async () => { throw new Error('no network in tests'); }, caches: { open: async () => ({ match: async () => null }) },
    console, URLSearchParams, URL, TextEncoder, Option: stub(), Audio: stub(), history: stub(), crypto: globalThis.crypto,
  });
  ctx.window = ctx.self = ctx;
  // Stop before the start-up lines at the bottom: the tests set up their own ledger instead.
  const cut = main.lastIndexOf('\nload();');
  if (cut < 0) throw new Error('Could not find the start-up lines in index.html');
  vm.runInContext(main.slice(0, cut), ctx);
  const run = code => vm.runInContext(code, ctx);
  const plain = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));   // drop the other world's prototypes
  return {
    run: code => plain(run(code)),
    call: (fn, ...args) => plain(run(fn)(...args)),
    setState: s => { ctx.__s = JSON.stringify(s); run('state=JSON.parse(__s); applyDefaults(); histCache=null;'); },
  };
}
