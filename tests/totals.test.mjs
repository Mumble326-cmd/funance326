// Totals: cancellations, Undo for Add all, statement matching, logged days, and what counts as saved.
// Every shop, card number and amount here is made up. This repo is public.
process.env.TZ = 'Asia/Colombo';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
const { loadApp } = await import('./load-app.mjs');

const app = loadApp();
// Freeze "today" at 27 Dec 2026, 9pm, so the tests give the same answer on any day.
app.run(`{ const Real=Date; Date=class extends Real{ constructor(...a){ a.length?super(...a):super(Real.parse('2026-12-27T21:00:00+05:30')); } static now(){ return Real.parse('2026-12-27T21:00:00+05:30'); } }; 0; }`);

const at = (time, day = '09') => `2026-12-${day}T${time}:30+05:30`;
const ampm = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const ride = (time, amount, day = '09', shop = 'UBER', card = '0000') => ({ received_at: at(time, day),
  text: `Dear Cardholder, Purchase at ${shop} COLOMBO LK for LKR ${amount}.00 on ${day}/12/26 ${ampm(time)} has been authorised on your debit card ending #${card}.` });
const cancel = (time, day = '09', card = '0000') => ({ received_at: at(time, day), text: `YOUR TRANSACTION AT UBER ON YOUR CARD ENDING WITH ${card} HAS BEEN CANCELLED.` });
const parse = texts => { app.run(`qlParse(${JSON.stringify(texts.map((x, i) => ({ id: 't' + i, text: x.text, day: x.received_at.slice(0, 10), at: x.received_at })))})`); };
// What each cancellation was matched to: the time of the ride, or 'ask'.
const picks = () => app.run(`qlRows.filter(r=>r.kind==='cancel').map(r=>!r.pick?'ask':r.pick[0]==='b'?qlRows[+r.pick.slice(2)].time:findEntry('expenses',r.pick.split(':')[2]).e.time)`);
const match = texts => { parse(texts); return picks(); };
const exp = (day, amount, category = 'Food', extra = {}) => ({ id: 'e' + day + amount + category, name: 'Test Shop', amount, category, type: 'One-off', date: new Date(day + 'T12:00:00+05:30').toISOString(), acctId: null, ...extra });
const total = () => app.run(`sumAmt(state.months['2026-12'].expenses)`);

beforeEach(() => { app.setState({ months: { '2026-12': { income: [], expenses: [] } }, liquids: [{ id: 'c', name: 'Main', amount: 100000, cur: 'LKR' }, { id: 's', name: 'Put away', amount: 0, cur: 'LKR' }], quickAcct: 'c' }); app.run('viewIndex=0; qlRows=[]; smsShown=[]; saveWorks=true;'); });
// Stand-in for save(): the real one answers true or false once DATA's change is merged.
app.run('var sfx=()=>{}; var saveWorks=true; save=()=>{ histCache=null; hideToast(); return saveWorks; }; 0');

/* ---- Cancellations ---- */
test('one ride and its cancellation are matched', () => assert.deepEqual(match([ride('19:00', 640), cancel('19:03')]), ['19:00']));
test('two bookings at one price: the later one is matched', () => assert.deepEqual(match([ride('19:00', 640), ride('19:02', 640), cancel('19:03')]), ['19:02']));
test('two prices: always ask', () => assert.deepEqual(match([ride('19:00', 640), ride('19:02', 650), cancel('19:03')]), ['ask']));
test('a ride that morning at another price: ask, even when one ride is much closer', () => assert.deepEqual(match([ride('08:00', 500), ride('19:00', 640), cancel('19:03')]), ['ask']));
test('a busy evening with several prices is never guessed', () => assert.deepEqual(match([
  ride('09:00', 500), ride('20:43', 780), ride('20:47', 790), cancel('20:53'), ride('20:53', 790), ride('21:13', 805), cancel('21:14')]), ['ask', 'ask']));
test('a ride booked after the cancellation is not the one cancelled', () => assert.deepEqual(match([ride('19:00', 640), cancel('19:03'), ride('19:03', 700)]), ['19:00']));
test('a text that arrived late still causes doubt', () => assert.deepEqual(match([ride('19:00', 640), cancel('19:03'), ride('19:01', 700)]), ['ask']));
test('the same cancellation sent twice only counts once', () => assert.deepEqual(match([ride('19:00', 640), ride('19:01', 640), cancel('19:03'), cancel('19:04')]), ['19:01', 'ask']));
test('a ride more than 24 hours earlier is not matched', () => assert.deepEqual(match([ride('19:00', 640, '08'), cancel('19:03', '09')]), ['ask']));
test('another card is never matched', () => assert.deepEqual(match([ride('19:00', 640, '09', 'UBER', '1111'), cancel('19:03')]), ['ask']));
test('an entry with no clock time means ask', () => {
  app.run(`state.months['2026-12'].expenses=${JSON.stringify([exp('2026-12-09', 640, 'Transport', { name: 'Uber' })])}`);
  assert.deepEqual(match([ride('19:00', 700), cancel('19:03')]), ['ask']);
});
test('same price but a different tag or account means ask', () => {
  for (const other of [{ category: 'Fun', acctId: 'c' }, { category: 'Transport', acctId: 's' }]) {
    app.run(`state.months['2026-12'].expenses=${JSON.stringify([exp('2026-12-09', 640, other.category, { name: 'Uber', time: '18:50', acctId: other.acctId, date: at('18:50') })])}; state.rules=[{id:'r',kw:'uber',cat:'Transport',type:'One-off'}]`);
    assert.deepEqual(match([ride('19:00', 640), cancel('19:03')]), ['ask']);
  }
});
test('same price either side of midnight on the last day of a month means ask', () => {
  app.run(`state.months['2026-11']={income:[],expenses:[${JSON.stringify(exp('2026-11-30', 640, 'Transport', { name: 'Uber', time: '23:50', acctId: 'c', date: '2026-11-30T23:50:00+05:30' }))}]}; state.rules=[{id:'r',kw:'uber',cat:'Transport',type:'One-off'}]`);
  assert.deepEqual(match([ride('00:10', 640, '01'), cancel('00:12', '01')]), ['ask']);
});
test('no automatic match can remove the wrong amount (400 made-up evenings)', () => {
  let seed = 7, autos = 0; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 400; n++) {
    let t = 420 + Math.floor(rnd() * 600); const x = [];
    for (let k = 0; k < 6 && t < 1430; k++) { const hm = `${String(t / 60 | 0).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      x.push(k && rnd() < .4 ? cancel(hm) : ride(hm, [500, 640, 790][Math.floor(rnd() * 3)])); t += 1 + Math.floor(rnd() * (rnd() < .3 ? 240 : 15)); }
    parse(x);
    const r = app.run(`(()=>{ const used=new Set(); let bad=0,n=0; qlRows.filter(r=>r.kind==='cancel'&&r.pick).forEach(r=>{ const p=+r.pick.slice(2); n++;
      if(qlRows.some(o=>o.kind==='expense'&&!o.dup&&o.i<r.i&&!used.has(o.i)&&o.amount!==qlRows[p].amount)) bad++; used.add(p); }); return [n,bad]; })()`);
    autos += r[0]; assert.equal(r[1], 0, JSON.stringify(x.map(y => y.text.slice(17, 90))));
  }
  assert.ok(autos > 50, 'the test never reached the automatic path');
});

/* ---- Add all, and Undo ---- */
test('unmatched cancellations are counted and stay on screen after Add all', () => {
  parse([ride('19:00', 640), ride('19:02', 650), cancel('19:03')]);
  assert.match(app.run('qlUnmatchedLine(qlRows)'), /1 cancellation is not matched.*too high/);
  app.run('qlCommit()');
  assert.equal(total(), 1290);
  assert.deepEqual(app.run('qlRows.map(r=>r.kind)'), ['cancel']);
  assert.deepEqual(app.run('smsShown'), ['t2']);
});
test('Undo puts back the entries, the balance, a removed ride and the cards', () => {
  app.run(`state.months['2026-12'].expenses=${JSON.stringify([exp('2026-12-09', 640, 'Transport', { id: 'old', name: 'Uber', time: '19:00', date: at('19:00'), acctId: 'c', acctDeduct: 640, acctCur: 'LKR' })])}`);
  const before = app.run('JSON.stringify(state)');
  parse([ride('10:00', 900, '10', 'ACME CAFE'), cancel('19:03')]);
  app.run('qlCommit()');
  assert.equal(total(), 900); assert.ok(app.run('window.undoUntil') > app.run('Date.now()'));
  app.run('undoDelete()');
  assert.equal(app.run('JSON.stringify(state)'), before);
  assert.deepEqual(app.run('qlRows.map(r=>r.kind)'), ['expense', 'cancel']);
  assert.deepEqual(app.run('smsShown'), ['t0', 't1']);
  assert.deepEqual(app.run('toClear.funance_sms'), []);
  assert.equal(app.run('window.undoUntil'), 0);
});
test('when the phone cannot save, nothing is added and the texts stay', () => {
  parse([ride('19:00', 640)]); const before = app.run('JSON.stringify(state)');
  app.run(`saveWorks=false; cleared=null; { const was=clearSms; clearSms=x=>{ cleared=x; return was(x); }; }; qlCommit(); 0`);
  assert.equal(app.run('JSON.stringify(state)'), before);
  assert.equal(app.run('cleared'), null); assert.equal(app.run('qlRows.length'), 1); assert.equal(app.run('window.undoUntil'), 0);
});

/* ---- Statement import ---- */
const stmt = rows => { let bal = 500000; const f = n => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return ['BALANCE AS OF 01-12-2026 500,000.00', ...rows.map(([d, shop, a]) => { bal -= a; return `${d} Dec 2026 ${d} Dec 2026 PURCHASE ${shop} ${f(a)} ${f(bal)}`; })]; };
const importing = (logged, rows) => { app.run(`state.months['2026-12'].expenses=${JSON.stringify(logged.map(([d, a, name = 'Acme Diner']) => exp('2026-12-' + d, a, 'Food', { id: d + a + Math.random(), name, src: 'sms', time: '20:00' })))}`);
  app.run(`impShow(parseComBank(${JSON.stringify(stmt(rows))}))`); return app.run('impRows.map(r=>r.dup)'); };
test('Friday bought, Monday posted: one purchase', () => assert.deepEqual(importing([['04', 4750]], [['07', 'ACME DINER', 4750]]), [true]));
test('Friday bought, Monday a holiday, Tuesday posted: one purchase', () => assert.deepEqual(importing([['04', 4750]], [['04', 'OTHER', 10], ['08', 'ACME DINER', 4750]]), [false, true]));
test('Friday to Tuesday when the bank did post on Monday: two purchases', () => assert.deepEqual(importing([['04', 4750]], [['07', 'OTHER', 10], ['08', 'ACME DINER', 4750]]), [false, false]));
test('three working days apart: two purchases', () => assert.deepEqual(importing([['07', 4750]], [['10', 'ACME DINER', 4750]]), [false]));
test('Friday and Monday both real, one logged: one is still new', () => {
  assert.deepEqual(importing([['04', 4750]], [['04', 'ACME DINER', 4750], ['07', 'ACME DINER', 4750]]), [true, false]);
  assert.equal(importing([['04', 4750]], [['07', 'ACME DINER', 4750], ['07', 'ACME DINER', 4750]]).filter(Boolean).length, 1);
});
test('another shop at the same price is not swallowed by the longer gap', () => assert.deepEqual(importing([['04', 4750]], [['07', 'ZED BOOKS', 4750]]), [false]));
test('the bank text arriving after the statement is caught too', () => {
  app.run(`state.months['2026-12'].expenses=${JSON.stringify([exp('2026-12-07', 4750, 'Food', { name: 'Acme Diner Colombo', src: 'combank' })])}`);
  parse([ride('20:00', 4750, '04', 'ACME DINER')]);
  assert.equal(app.run('qlRows[0].dup'), true);
});
test('a statement marks its days as checked, even with nothing new in it', () => {
  importing([['02', 100], ['11', 100]], [['02', 'ACME DINER', 100], ['11', 'ACME DINER', 100]]);
  app.run('impCommit()');
  assert.equal(app.run(`loggedDays('2026-12').logged`), 10);
  assert.equal(app.run(`state.months['2026-12'].expenses.length`), 2);
});

/* ---- Logged days ---- */
const month = days => app.run(`state.months['2026-12'].expenses=${JSON.stringify(days.map(d => exp('2026-12-' + String(d).padStart(2, '0'), 2000)))}; state.months['2026-12'].income=[{id:'i',type:'Salary',name:'Salary',amount:200000,date:'2026-12-24T06:30:00.000Z'}];`);
const patchy = [1, 2, 5, 6, 9, 10, 13, 14, 17, 18, 22, 23, 26];
test('half a month logged is not enough to compare', () => {
  month(patchy); assert.deepEqual(app.run(`loggedDays('2026-12')`), { logged: 14, days: 27, enough: false });   // 13 days plus payday
  assert.equal(app.run('monthPace()'), null);
  assert.ok(app.run('storyData().missing') > 0); assert.equal(app.run('storyData().habit'), null);
  assert.match(app.run('reportMonth()'), /days have nothing logged/); assert.doesNotMatch(app.run('reportMonth()'), /\d no-spend day/);
});
test('a well logged month still gets its forecast, and an empty today is not held against it', () => {
  month(Array.from({ length: 26 }, (_, i) => i + 1)); const d = app.run(`loggedDays('2026-12')`);
  assert.deepEqual(d, { logged: 26, days: 27, enough: true }); assert.ok(app.run('monthPace()'));
  assert.equal(app.run('storyData().missing'), 0);
});
test('a forgotten week is never enough, and neither is an empty or future month', () => {
  month([...Array(20).keys()].map(i => i + 1).filter(d => d < 8 || d > 14).concat([21, 22, 23, 24, 25, 26]));
  assert.equal(app.run(`loggedDays('2026-12').enough`), false);
  assert.equal(app.run(`loggedDays('2026-10').enough`), false); assert.deepEqual(app.run(`loggedDays('2027-01')`), { logged: 0, days: 0, enough: false });
});

/* ---- Spent, Kept, Saved, Left over ---- */
const save30 = { move: { id: 'm', name: 'Main → Put away', src: 'move', fromId: 'c', toId: 's', amount: 30000, date: '2026-12-26T06:30:00.000Z' }, tag: exp('2026-12-26', 30000, 'Savings') };
const money = ({ flag, move, tag, back }) => { app.run(`{ const m=state.months['2026-12']; m.income=[{id:'i',type:'Salary',amount:200000,date:'2026-12-24T06:30:00.000Z'}];
  m.expenses=${JSON.stringify([exp('2026-12-05', 54000), ...(tag ? [save30.tag] : [])])}; m.transfers=${JSON.stringify([...(move ? [save30.move] : []), ...(back ? [{ ...save30.move, id: 'b', fromId: 's', toId: 'c', amount: 10000 }] : [])])}; ${flag ? 'state.liquids[1].savings=true;' : ''} }`);
  const o = app.run(`reportSplit('2026-12')`); return [o.out, o.kept, o.saved, o.left]; };
test('a saving counts the same whether it is tagged or moved', () => {
  assert.deepEqual(money({ tag: true }), [54000, 146000, 30000, 116000]);
  assert.deepEqual(money({ move: true, flag: true }), [54000, 146000, 30000, 116000]);
});
test('taking money back out of savings lowers Saved, not Kept', () => assert.deepEqual(money({ move: true, back: true, flag: true }), [54000, 146000, 20000, 126000]));
test('an old ledger with no savings account marked reads as before', () => assert.deepEqual(money({ move: true }), [54000, 146000, 0, 146000]));
test('the same saving logged both ways is pointed out', () => {
  money({ move: true, tag: true, flag: true }); assert.equal(app.run(`savedTwice('2026-12').length`), 1);
  money({ move: true, flag: true }); assert.equal(app.run(`savedTwice('2026-12').length`), 0);
});
test('a moved saving becomes a saved tile in the replay', () => {
  money({ move: true, flag: true }); app.run(`for(let i=0;i<5;i++) state.months['2026-12'].expenses.push({id:'z'+i,name:'Z',amount:10,category:'Food',type:'One-off',date:'2026-12-0'+(i+1)+'T06:30:00.000Z'})`);
  assert.deepEqual(app.run(`storyData().tiles.filter(t=>t.kind==='saved').map(t=>t.amt)`), [30000]);
});
