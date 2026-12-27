// Balances, currencies, fixed costs, calendar days and the commit hook.
// Every shop, card number and amount here is made up. This repo is public.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp } from './load-app.mjs';

const app = loadApp(), HOME = 'Asia/Colombo';
// No page here, so give the forms plain boxes to read, a clock we can set, and no drawing.
app.run(`var boxes={}, said='', answer=true;
  document.getElementById=k=>boxes[k]??={value:'',dataset:{},style:{},classList:{add(){},remove(){},toggle(){}},focus(){},querySelector(){return null}};
  sfx=()=>{}; focusEntry=()=>{}; render=()=>{}; save=()=>true; setCat=()=>{}; toast=(m,b)=>{said=m;undoCopy=b||null}; confirm=m=>{said=m;return answer};
  var NOW=0; { const D=Date; Date=class extends D{ constructor(...a){ a.length?super(...a):super(NOW); } static now(){ return NOW; } }; } 0`);
const now = iso => app.run(`NOW=${Date.parse(iso)}`);
const fill = v => app.run(`Object.entries(${JSON.stringify(v)}).forEach(([k,x])=>{document.getElementById(k).value=x})`);
const accounts = () => [{ id: 'a', name: 'Main', amount: 100000, cur: 'LKR' }, { id: 'u', name: 'Dollars', amount: 1000, cur: 'USD' }];
const set = (s = {}) => app.setState({ months: {}, liquids: accounts(), rates: { LKR: 1, USD: 300 }, ...s });
const bal = () => app.run('state.liquids.map(a=>a.amount)');
const spend = (amt, acct = 'a', cur = 'LKR', date = '2026-12-10', name = 'Test Shop') => { fill({ expName: name, expAmt: amt, expCur: cur, expCat: 'Food', expType: 'One-off', expAcct: acct, expDate: date }); app.run('addExpense()'); };
const earn = (amt, acct = 'a', cur = 'LKR') => { fill({ incAmt: amt, incCur: cur, incType: 'Salary', incAcct: acct, incDate: '2026-12-10' }); app.run('addIncome()'); };
const move = (from, to, amt) => { fill({ mvFrom: from, mvTo: to, mvAmt: amt, mvDate: '2026-12-10' }); app.run('addMove()'); };
const edit = (field, id, v) => { app.run(`editing={field:'${field}',id:'${id}'}`); fill(v); app.run('saveEdit()'); };
const only = (f = 'expenses') => app.run(`Object.values(state.months).flatMap(m=>m.${f}||[])[0]`);
const editFields = (e, v) => ({ edAmt: e.amount, edAcct: e.acctId || '', edDate: app.run(`qlDay(new Date('${e.date}'))`), edCat: e.category || '', edType: e.type, edName: e.name, edNote: '', ...v });

beforeEach(() => { process.env.TZ = HOME; now('2026-12-15T09:00:00+05:30'); app.run("answer=true; said=''; editing=null; explaining=null"); set(); });
after(() => { process.env.TZ = HOME; });

/* ---- Account balances ---- */
test('spending leaves an account, income enters it, each in its own currency', () => {
  spend(3000, 'a'); assert.deepEqual(bal(), [97000, 1000]);
  spend(3000, 'u'); assert.deepEqual(bal(), [97000, 990]);
  earn(5000, 'a'); assert.deepEqual(bal(), [102000, 990]);
  spend(10, 'a', 'USD'); assert.deepEqual(bal(), [99000, 990]);
});
test('deleting an entry puts the money back, even after the rate changed', () => {
  spend(3000, 'u'); app.run('state.rates.USD=350'); app.run(`removeMonth('expenses','${only().id}')`);
  assert.deepEqual(bal(), [100000, 1000]);
  earn(500, 'a'); app.run(`removeMonth('income','${only('income').id}')`);
  assert.deepEqual(bal(), [100000, 1000]);
});
test('deleting an entry after its account changed currency converts what goes back', () => {
  spend(3000, 'a'); app.run("state.liquids[0].cur='USD'; state.liquids[0].amount=100"); app.run(`removeMonth('expenses','${only().id}')`);
  assert.equal(bal()[0], 110);
});
test('editing an amount moves the balance by the difference only', () => {
  spend(3000, 'a'); const e = only(); edit('expenses', e.id, editFields(e, { edAmt: 5000 }));
  assert.deepEqual(bal(), [95000, 1000]);
  edit('expenses', e.id, editFields(only(), { edAcct: 'u' })); assert.deepEqual(bal(), [100000, 983.33]);
  edit('expenses', e.id, editFields(only(), { edAcct: '' })); assert.deepEqual(bal(), [100000, 1000]);
});
test('a newer exchange rate does not creep in when an amount is edited', () => {
  spend(3000, 'u'); app.run('state.rates.USD=600'); const e = only(); edit('expenses', e.id, editFields(e, { edAmt: 6000 }));
  assert.equal(bal()[1], 980);
});
test('editing only a note leaves a hand-corrected balance alone', () => {
  spend(3000, 'a'); app.run("correctBalance('a',50000,'you')"); const e = only(); edit('expenses', e.id, editFields(e, { edNote: 'lunch' }));
  assert.equal(bal()[0], 50000); assert.equal(only().note, 'lunch');
});
test('a move leaves one account and enters the other, and deleting it undoes both', () => {
  move('u', 'a', 10); assert.deepEqual(bal(), [103000, 990]);
  app.run(`removeMove('2026-12','${only('transfers').id}')`); assert.deepEqual(bal(), [100000, 1000]);
  move('a', 'a', 10); assert.deepEqual(bal(), [100000, 1000]);
});
test('typing over a balance keeps a note of the gap, and explaining it does not move money', () => {
  app.run("correctBalance('a',90000,'you')");
  const b = app.run('state.balanceLog[0]'); assert.deepEqual([b.from, b.to, bal()[0]], [100000, 90000, 90000]);
  app.run(`explaining='${b.id}'`); spend(4000, '');
  assert.equal(bal()[0], 90000); assert.equal(app.run('gapLeft(state.balanceLog[0])'), 6000);
});
test('200 random add, edit, move and delete runs always return to the start', () => {
  let seed = 7; const R = n => (seed = (seed * 1103515245 + 12345) % 2147483648, Math.floor(seed / 65536) % n), pick = a => a[R(a.length)], money = () => (R(30000) + 1) / 100;
  for (let run = 0; run < 200; run++) {
    set();
    for (let i = 0; i < 12; i++) {
      const all = app.run('allExpenses()'), what = R(5);
      if (what < 2) spend(money(), pick(['a', 'u', '']), pick(['LKR', 'USD']), pick(['2026-11-10', '2026-12-10']), 'Shop ' + 'abcdef'[R(6)]);
      else if (what === 2) earn(money(), pick(['a', 'u']), pick(['LKR', 'USD']));
      else if (what === 3 && all.length) { const e = pick(all); edit('expenses', e.id, editFields(e, { edAmt: money(), edAcct: pick(['a', 'u', '']), edDate: pick(['2026-11-12', '2026-12-12']) })); }
      else { const f = pick(['a', 'u']); move(f, f === 'a' ? 'u' : 'a', money()); }
    }
    app.run(`Object.keys(state.months).forEach(k=>{ const m=state.months[k];
      ['expenses','income'].forEach(f=>[...(m[f]||[])].forEach(e=>removeMonth(f,e.id))); [...(m.transfers||[])].forEach(e=>removeMove(k,e.id)); })`);
    assert.equal(app.run("Object.values(state.months).flatMap(m=>[...(m.expenses||[]),...(m.income||[]),...(m.transfers||[])]).length"), 0);
    bal().forEach((v, i) => assert.ok(Math.abs(v - accounts()[i].amount) <= 0.02, `run ${run}: ${v}`));   // a cent of rounding is fine
  }
});

/* ---- Currencies ---- */
test('a currency an account uses cannot be removed, and we say where', () => {
  app.run("removeCurrency('USD')"); assert.ok(app.run("state.currencies.includes('USD')")); assert.match(app.run('said'), /Dollars/);
  app.run("removeCurrency('BDT')"); assert.ok(!app.run("state.currencies.includes('BDT')"));
});
test('a currency already removed by mistake comes back if an account uses it', () => {
  set({ currencies: ['LKR'] }); assert.ok(app.run("state.currencies.includes('USD')"));
});
test('a missing rate is never treated as 1', () => {
  set({ currencies: ['LKR', 'CHF'], liquids: [{ id: 'c', name: 'Swiss', amount: 100, cur: 'CHF' }, accounts()[0]] });
  assert.equal(app.run('state.rates.CHF'), undefined);
  assert.equal(app.run('Number.isNaN(toLkr(100,"CHF"))'), true);
  assert.equal(app.run('sumLkr(state.liquids)'), 100000);
  assert.match(app.run('noRateNote(state.liquids)'), /CHF 100/);
  assert.equal(app.call('parseComBankSMS', 'Purchase at TEST SITE for CHF 10.00 on 05/12/26 01:08 PM has been authorised on your debit card ending #0000.').type, 'norate');
});
test('spending with no rate is refused, and no balance ever becomes NaN', () => {
  set({ currencies: ['LKR', 'CHF'], liquids: [{ id: 'c', name: 'Swiss', amount: 100, cur: 'CHF' }, accounts()[0]] });
  spend(10, 'a', 'CHF'); spend(10, 'c'); earn(10, 'c'); move('c', 'a', 5); move('a', 'c', 5);
  assert.deepEqual(bal(), [100, 100000]); assert.equal(app.run('allExpenses().length'), 0); assert.match(app.run('said'), /CHF rate/);
  app.run("applyAcct({amount:50},'c','out')"); assert.equal(bal()[0], 100);
  app.run("setCur('CHF')"); assert.equal(app.run('state.viewCur'), 'LKR');
});
test('an entry whose account has no rate now can still be deleted, balance untouched', () => {
  spend(3000, 'a'); app.run("state.liquids[0].cur='CHF'; state.currencies.push('CHF')"); app.run(`removeMonth('expenses','${only().id}')`);
  assert.equal(bal()[0], 97000); assert.equal(app.run('allExpenses().length'), 0); assert.match(app.run('said'), /balance/);
});
test('changing an account currency asks first, shows both values, and can be undone', () => {
  app.run('answer=false'); app.run("setAcctCur('a','USD')");
  assert.equal(app.run('state.liquids[0].cur'), 'LKR'); assert.match(app.run('said'), /LKR 100,000/); assert.match(app.run('said'), /30,000,000/);
  app.run('answer=true'); app.run("setAcctCur('a','USD')"); assert.equal(app.run('state.liquids[0].cur'), 'USD');
  assert.ok(app.run('!!undoCopy')); app.run('undoDelete()'); assert.equal(app.run('state.liquids[0].cur'), 'LKR');
});
test('a gap in a currency no longer listed is explained in rupees', () => {
  set({ currencies: ['LKR'], liquids: [accounts()[0]], balanceLog: [{ id: 'g', date: '2026-12-10T06:30:00Z', name: 'Old', cur: 'USD', from: 100, to: 50 }] });
  app.run("showPage=()=>{}; document.getElementById('expName').scrollIntoView=()=>{}; 0"); app.run("explainGap('g')");
  assert.deepEqual([app.run("boxes.expCur.value"), Number(app.run("boxes.expAmt.value"))], ['LKR', 15000]);
});

/* ---- Fixed costs and "Until payday" ---- */
const rent = (day, amount = 40000, x = {}) => ({ id: 'r' + day + Math.random(), name: 'Test Landlord', amount, category: 'Rent', type: 'Recurring', date: day + 'T06:30:00.000Z', ...x });
const months = (o, more = {}) => set({ payday: 31, liquids: [accounts()[0]], months: Object.fromEntries(Object.entries(o).map(([k, e]) => [k, { expenses: e }])), ...more });
const free = () => app.run('untilPayday().free'), toCome = () => app.run('regularCosts().reduce((s,c)=>s+(c.paid?0:c.left),0)');
test('rent paid once, in two parts, or tagged One-off is still due', () => {
  months({ '2026-11': [rent('2026-11-20')] }); assert.deepEqual([toCome(), free()], [40000, 60000]);
  months({ '2026-11': [rent('2026-11-20', 20000), rent('2026-11-25', 20000)] }); assert.deepEqual([toCome(), free()], [40000, 60000]);
  months({ '2026-11': [rent('2026-11-20', 40000, { type: 'One-off' })] }); assert.deepEqual([toCome(), free()], [40000, 60000]);
});
test('half of the rent paid leaves the other half due', () => {
  months({ '2026-11': [rent('2026-11-20')], '2026-12': [rent('2026-12-10', 20000)] }); assert.deepEqual([toCome(), free()], [20000, 80000]);
});
test('rent paid early last month is not due again until the month after', () => {
  const early = [rent('2026-11-01'), rent('2026-11-29')];
  months({ '2026-10': [rent('2026-10-01')], '2026-11': early }); assert.equal(toCome(), 0);
  now('2027-01-10T09:00:00+05:30'); months({ '2026-10': [rent('2026-10-01')], '2026-11': early, '2026-12': [] }); assert.equal(toCome(), 40000);
});
test('always paying in two halves is not mistaken for paying early', () => {
  months({ '2026-10': [rent('2026-10-01', 20000), rent('2026-10-28', 20000)], '2026-11': [rent('2026-11-01', 20000), rent('2026-11-28', 20000)] }); assert.equal(toCome(), 40000);
});
test('rent is never taken off twice', () => {
  now('2026-12-27T09:00:00+05:30');   // payday 25 Jan; December rent not logged, January rent due on the 1st
  months({ '2026-11': [rent('2026-11-01')] }, { payday: 25 }); assert.equal(free(), 60000);
  months({ '2026-11': [rent('2026-11-01')], '2026-12': [rent('2026-12-01')] }, { payday: 25 }); assert.equal(free(), 60000);
  months({ '2026-11': [rent('2026-11-01')], '2026-12': [rent('2026-12-01'), rent('2026-12-26')] }, { payday: 25 }); assert.equal(free(), 100000);   // January already paid
});
test('one big One-off in Phone is not expected again, a repeated one is', () => {
  const phone = d => rent(d, 90000, { name: 'Test Phones', category: 'Phone', type: 'One-off' });
  months({ '2026-11': [phone('2026-11-20')] }); assert.equal(toCome(), 0);
  months({ '2026-10': [phone('2026-10-20')], '2026-11': [phone('2026-11-20')] }); assert.equal(toCome(), 90000);
});
test('the paid tick clears what is still to come, for one month, and touches nothing else', () => {
  months({ '2026-11': [rent('2026-11-20')] });
  const before = app.run('[state.months, state.liquids, monthPace()]'), k = app.run('regularCosts()[0].k');
  app.call('togglePaid', k); assert.deepEqual([toCome(), free()], [0, 100000]);
  assert.deepEqual(app.run('[state.months, state.liquids, monthPace()]'), before);   // the forecast still expects the money to go
  assert.deepEqual(app.run('state.paidTicks'), { '2026-12': [k] });
  app.call('togglePaid', k); assert.equal(free(), 60000); assert.deepEqual(app.run('state.paidTicks'), {});
  app.call('togglePaid', k); now('2027-01-10T09:00:00+05:30'); app.run("state.months['2026-12']={expenses:[" + JSON.stringify(rent('2026-12-20')) + ']}'); assert.equal(free(), 60000);   // a new month starts unticked
});
test('damaged ticks are ignored', () => {
  for (const paidTicks of [5, 'x', { '2026-12': 'test landlord' }, [], null]) { months({ '2026-11': [rent('2026-11-20')] }, { paidTicks }); assert.equal(free(), 60000); app.call('togglePaid', app.run('regularCosts()[0].k')); assert.equal(free(), 100000); }
});

/* ---- Calendar days ---- */
test('dates that do not exist are refused, real ones are not', () => {
  for (const d of ['31/02/26', '29/02/26', '31/04/26', '00/01/26', '12/13/26']) assert.equal(app.call('qlDate', d), null, d);
  assert.equal(app.call('qlDate', '29/02/28'), '2028-02-29'); assert.equal(app.call('qlDate', '5/3/2026'), '2026-03-05');
  assert.equal(app.call('parseComBankSMS', 'Cash withdrawal LKR 1,000.00 at TEST ROAD on 31/02/26 10:00 AM'), null);
});
test('new entries keep their day in any time zone', () => {
  spend(500); earn(500); move('a', 'u', 300);
  for (const [f] of [['expenses'], ['income'], ['transfers']]) {
    assert.equal(only(f).day, '2026-12-10');
    for (const tz of ['Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Hong_Kong', HOME]) { process.env.TZ = tz; assert.equal(app.run(`qlDay(dateOf(Object.values(state.months).flatMap(m=>m.${f}||[])[0]))`), '2026-12-10', tz); }
  }
});
test('an old entry without a day still reads from its date, and a damaged day is ignored', () => {
  assert.equal(app.run("qlDay(dateOf({date:'2026-12-10T06:30:00.000Z'}))"), '2026-12-10');
  assert.equal(app.run("qlDay(dateOf({date:'2026-12-10T06:30:00.000Z',day:'<b>'}))"), '2026-12-10');
  assert.equal(app.run("isNaN(dateOf({date:'nonsense'}))"), true);
});
test('adding a note abroad never moves an entry to another month', () => {
  const late = { id: 'n', name: 'Test Cafe', amount: 500, category: 'Food', type: 'One-off', time: '23:10', date: '2026-11-30T17:40:00.000Z' };
  for (const e of [late, { ...late, day: '2026-11-30' }]) {
    set({ months: { '2026-11': { expenses: [e] } } }); process.env.TZ = 'Asia/Hong_Kong';
    edit('expenses', 'n', editFields(e, { edNote: 'hi', edDate: app.run("qlDay(dateOf(findEntry('expenses','n').e))") }));
    assert.equal(app.run("state.months['2026-11'].expenses[0].note"), 'hi'); assert.equal(app.run("state.months['2026-11'].expenses[0].date"), e.date); process.env.TZ = HOME;
  }
});
test('changing the date moves the entry and its day', () => {
  spend(500); const e = only(); edit('expenses', e.id, editFields(e, { edDate: '2026-11-02' }));
  assert.equal(app.run("state.months['2026-11'].expenses[0].day"), '2026-11-02'); assert.equal(app.run("state.months['2026-12'].expenses.length"), 0);
});

/* ---- The commit hook ---- */
const hook = fileURLToPath(new URL('../.githooks/pre-commit', import.meta.url));
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'funance-hook-')), git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: 'pipe', env });
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of Object.keys(env)) if (/^GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX)$/.test(k)) delete env[k];
  mkdirSync(join(dir, '.githooks')); copyFileSync(hook, join(dir, '.githooks/pre-commit')); chmodSync(join(dir, '.githooks/pre-commit'), 0o755);
  writeFileSync(join(dir, 'sw.js'), "const CACHE = 'funance-1';\n");
  writeFileSync(join(dir, 'index.html'), "<p>one</p>\n<script>\nconst BUILD = 'funance-1';\n</script>\n");
  git('init', '-q'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'test'); git('config', 'core.hooksPath', '.githooks'); git('add', '.');
  const commit = (extra = {}, ...a) => spawnSync('git', ['commit', '-m', 'x', ...a], { cwd: dir, encoding: 'utf8', env: { ...env, ...extra } });
  return { dir, git, commit, read: f => readFileSync(join(dir, f), 'utf8'), write: (f, s) => writeFileSync(join(dir, f), s), done: () => rmSync(dir, { recursive: true, force: true }) };
}
test('the hook stamps both files the same, and leaves unstaged edits out of the commit', () => {
  const r = repo();
  try {
    assert.equal(r.commit().status, 0);
    const stamp = s => s.match(/funance-(\d{14})/)?.[1];
    assert.ok(stamp(r.git('show', 'HEAD:index.html'))); assert.equal(stamp(r.git('show', 'HEAD:index.html')), stamp(r.git('show', 'HEAD:sw.js'))); assert.equal(r.git('status', '--short'), '');
    r.write('index.html', r.read('index.html') + '<!-- not ready -->\n'); r.write('note.txt', 'x'); r.git('add', 'note.txt');
    assert.equal(r.commit().status, 0);
    assert.doesNotMatch(r.git('show', 'HEAD:index.html'), /not ready/); assert.match(r.read('index.html'), /not ready/);
    assert.equal(stamp(r.git('show', 'HEAD:index.html')), stamp(r.read('index.html')));
    assert.equal(r.commit({}, '-a').status, 0); assert.match(r.git('show', 'HEAD:index.html'), /not ready/);
  } finally { r.done(); }
});
test('the hook refuses broken JavaScript, and still works without node', () => {
  const r = repo();
  try {
    assert.equal(r.commit().status, 0);
    for (const [f, bad] of [['index.html', '<script>\nfunction x((({\n</script>\n'], ['sw.js', 'const = 1;\n']]) {
      const good = r.read(f); r.write(f, good + bad); r.git('add', f);
      const c = r.commit(); assert.notEqual(c.status, 0, f); assert.match(c.stderr + c.stdout, new RegExp(f.replace('.', '\\.')));
      r.write(f, good); r.git('add', f);
    }
    r.write('note.txt', 'x'); r.git('add', 'note.txt');
    const c = r.commit({ FUNANCE_NODE: 'no-such-node' }); assert.equal(c.status, 0, c.stderr); assert.match(c.stderr + c.stdout, /skipp/i);
  } finally { r.done(); }
});
test('an entry moved by an older version of the app follows its new date', () => {
  assert.equal(app.run("qlDay(dateOf({date:'2026-11-03T06:30:00.000Z',day:'2026-12-10'}))"), '2026-11-03');
  process.env.TZ = 'Pacific/Kiritimati'; assert.equal(app.run("qlDay(dateOf({date:'2026-12-09T10:05:00.000Z',day:'2026-12-10',time:'00:05'}))"), '2026-12-10'); process.env.TZ = HOME;
});
/* ---- Gaps found by planting bugs ---- */
test('a cancelled payment gives its money back, once, and the same text stays out', () => {
  app.run("qlRender=()=>{}; qlMsg=()=>{}; hideToast=()=>{}; 0");
  const text = 'Purchase at TEST RIDES for LKR 700.00 on 15/12/26 08:00 AM has been authorised on your debit card ending #0000.', parse = t => { fill({ qlText: t }); app.run('qlParse()'); return app.run('qlRows'); };
  parse(text); app.run('qlCommit()'); assert.equal(bal()[0], 99300);
  parse(text + '\n\nYOUR TRANSACTION AT TEST RIDES ON YOUR CARD ENDING WITH 0000 HAS BEEN CANCELLED.');
  app.run("qlRows.filter(r=>r.kind==='cancel').forEach(r=>{ if(!r.pick) r.pick=qlCancelOptions(r).find(o=>o.v[0]==='e').v; }); qlCommit()");
  assert.equal(bal()[0], 100000); assert.equal(app.run('allExpenses().length'), 0);
  assert.equal(parse(text)[0].dup, true);
});
test('today and last month follow the phone, just after midnight and on the 31st', () => {
  now('2026-12-31T00:20:00+05:30'); assert.equal(app.run('todayISO()'), '2026-12-31'); assert.equal(app.run('keyFromIndex(-1)'), '2026-11');
  now('2027-03-31T12:00:00+05:30'); assert.equal(app.run('keyFromIndex(-1)'), '2027-02'); assert.equal(app.run('keyFromIndex(-13)'), '2026-02');
});
test('budgets, rates, goals and shown amounts keep their numbers', () => {
  set({ budgets: { Food: 5000 }, goals: [{ id: 'g', name: 'Trip', target: 90000, saved: 0 }], viewCur: 'USD' });
  assert.equal(app.call('budgetOf', 'Food'), 5000); app.run("setRate('USD',0)"); assert.equal(app.run('state.rates.USD'), 300);
  app.run("setGoalSaved('g',10)"); assert.equal(app.run('state.goals[0].saved'), 3000); assert.match(app.call('fmt', 3000, 'USD'), /^USD 10$/);
});
