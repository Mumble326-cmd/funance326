// Where fixed costs, savings, cancellations and travelling meet. Made-up shops, cards and amounts only.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './load-app.mjs';

const app = loadApp(), HOME = 'Asia/Colombo', ZONES = [HOME, 'Asia/Dhaka', 'Asia/Hong_Kong', 'Europe/London'];
app.run(`sfx=()=>{}; render=()=>{}; qlRender=()=>{}; save=()=>true; var said=''; toast=m=>{said=m};
  var NOW=0; { const D=Date; Date=class extends D{ constructor(...a){ a.length?super(...a):super(NOW); } static now(){ return NOW; } }; } 0`);
const now = iso => app.run(`NOW=${Date.parse(iso)}`);
const zone = tz => { process.env.TZ = tz; };
const main = { id: 'a', name: 'Main', amount: 100000, cur: 'LKR' };
const set = (months, more = {}) => app.setState({ payday: 31, liquids: [main, { id: 's', name: 'Put away', amount: 0, cur: 'LKR', savings: true }], quickAcct: 'a', months: Object.fromEntries(Object.entries(months).map(([k, v]) => [k, { income: [], expenses: [], ...v }])), ...more });
const cost = (day, name, amount, category, more = {}) => ({ id: name + day, name, amount, category, type: 'Recurring', day, date: day + 'T06:30:00.000Z', ...more });
const free = () => app.run('untilPayday().free');
const text = (id, at, t) => ({ id, at, text: t, day: at.slice(0, 10) });
const clock = t => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const buy = (shop, amt, day, t) => text(shop + day + t, `${day}T${t}:20+05:30`, `Dear Cardholder, Purchase at ${shop} COLOMBO LK for LKR ${amt}.00 on ${day.slice(8)}/${day.slice(5, 7)}/26 ${clock(t)} has been authorised on your debit card ending #0000.`);
const cancel = (day, t) => text('c' + day + t, `${day}T${t}:30+05:30`, 'YOUR TRANSACTION AT DEMO CABS COLOMBO LK ON YOUR CARD ENDING WITH 0000 HAS BEEN CANCELLED.');
const parse = list => app.run(`qlParse(${JSON.stringify(list)}); qlRows.map(r=>[r.kind,!!r.dup,r.pick||''])`);

beforeEach(() => { zone(HOME); now('2026-12-15T09:00:00+05:30'); app.run("qlRows=[]; smsShown=[]; 0"); });
after(() => { zone(HOME); });

test('rent that was ticked last month, never logged, is still expected this month', () => {
  now('2027-01-10T09:00:00+05:30'); const k = 'test landlord', nov = { expenses: [cost('2026-11-20', 'Test Landlord', 40000, 'Rent')] };
  set({ '2026-11': nov, '2026-12': {} }, { paidTicks: { '2026-12': [k] } }); assert.equal(free(), 60000);
  now('2027-02-10T09:00:00+05:30'); app.run('state.payday=28');
  set({ '2026-11': nov, '2026-12': {}, '2027-01': {} }, { payday: 28, paidTicks: { '2026-12': [k], '2027-01': [k] } }); assert.equal(free(), 60000);
  set({ '2026-11': nov, '2026-12': {}, '2027-01': {} }, { payday: 28, paidTicks: { '2026-12': [k] } }); assert.equal(free(), 100000);   // neither logged nor ticked: it has stopped
});
test('a saving made with Move money counts as this month’s saving, not one still to come', () => {
  const nov = { expenses: [cost('2026-11-20', 'Test Savings', 30000, 'Savings')] };
  const move = a => ({ id: 'm', name: 'Main → Put away', src: 'move', fromId: 'a', toId: 's', amount: a, day: '2026-12-10', date: '2026-12-10T06:30:00.000Z' });
  set({ '2026-11': nov, '2026-12': {} }); assert.equal(free(), 70000);
  set({ '2026-11': nov, '2026-12': { transfers: [move(30000)] } }); assert.equal(free(), 100000);
  set({ '2026-11': nov, '2026-12': { transfers: [move(10000)] } }); assert.equal(free(), 80000);
});
test('a cancelled ride is matched the same way in every time zone', () => {
  for (const tz of ZONES) { zone(tz); set({});
    assert.equal(parse([buy('DEMO CABS', 500, '2026-12-10', '08:00'), buy('DEMO CABS', 640, '2026-12-10', '19:00'), cancel('2026-12-10', '19:03')])[2][2], '', tz + ' two prices');
    assert.equal(parse([buy('DEMO CABS', 640, '2026-12-10', '19:00'), cancel('2026-12-10', '19:03')])[1][2], 'b:0', tz + ' one ride');
    assert.equal(parse([buy('DEMO CABS', 500, '2026-12-09', '20:00'), buy('DEMO CABS', 640, '2026-12-10', '19:00'), cancel('2026-12-10', '19:03')])[2][2], '', tz + ' evening before'); }
});
test('a text sent again is caught in every time zone, for new and old entries', () => {
  const late = { id: 'x', name: 'Demo Mart Colombo', amount: 900, category: 'Food', type: 'One-off', time: '23:45', date: '2026-11-30T18:15:00.000Z', src: 'sms' };
  for (const tz of ZONES) for (const e of [late, { ...late, day: '2026-11-30' }]) { zone(tz); set({ '2026-11': { expenses: [e] } });
    assert.equal(app.run("qlDay(dateOf(state.months['2026-11'].expenses[0]))"), '2026-11-30', tz);
    assert.equal(parse([buy('DEMO MART', 900, '2026-11-30', '23:45')])[0][1], true, tz); }
  zone('America/New_York'); set({ '2026-11': { expenses: [{ ...late, time: '02:10', date: '2026-11-29T20:40:00.000Z' }] } });
  assert.equal(app.run("qlDay(dateOf(state.months['2026-11'].expenses[0]))"), '2026-11-30');
});
test('something typed today is not confused with last night’s card payment', () => {
  for (const tz of ZONES) { zone(tz); now('2026-12-10T14:00:00+05:30');
    set({ '2026-12': { expenses: [{ id: 'x', name: 'Demo Mart', amount: 900, category: 'Food', type: 'One-off', time: '23:45', day: '2026-12-09', date: '2026-12-09T18:15:00.000Z', src: 'sms' }] } });
    app.run("document.getElementById('qlText').value='dinner 900'; 0"); app.run('var gid=document.getElementById; document.getElementById=k=>k==="qlText"?{value:"dinner 900"}:gid(k); 0');
    app.run('qlParse(); document.getElementById=gid; 0'); assert.deepEqual(app.run('qlRows.map(r=>[r.kind,r.dup])'), [['expense', false]], tz); }
});
test('a deposit text keeps the bank’s day, wherever the phone is', () => {
  for (const tz of ZONES) { zone(tz); set({}); app.run(`smsRows=[{id:'d',text:'CRM Deposit at 22:30 for Rs. 5,000.00',received_at:'2026-11-30T22:30:10+05:30'}]; smsShown=[]; document.getElementById('qlCard').scrollIntoView=null; reviewSms(); 0`);
    assert.equal(app.run('qlRows[0].date'), '2026-11-30', tz); }
});
test('totals by day, gaps and the report agree in every time zone, old and new entries mixed', () => {
  now('2026-12-15T12:00:00+05:30'); let first;
  for (const tz of ZONES) { zone(tz);
    set({ '2026-11': { expenses: [{ ...cost('2026-11-30', 'Demo Mart', 777, 'Food', { type: 'One-off' }), day: undefined, time: '23:50', date: '2026-11-30T18:20:00.000Z' }, cost('2026-11-01', 'Demo Cafe', 300, 'Food', { type: 'One-off', time: '00:05', date: '2026-10-31T18:35:00.000Z' })] },
      '2026-12': { transfers: [{ id: 'm', src: 'move', fromId: 'a', toId: 's', name: 'x', amount: 10, day: '2026-12-01', date: '2026-12-01T06:30:00.000Z' }] } });
    const r = app.run(`viewIndex=-1; [reportSplit('2026-11').out, reportSplit('2026-11',29).out, [...daysOn('2026-11')].sort(), reportMonth(), savingMoves('2026-12').length, catSpendTo('2026-11',1)]`);
    first ??= r; assert.deepEqual(r, first, tz); assert.equal(r[1], 300); }
});
test('deleting a move says so when a missing rate leaves one side as it was', () => {
  set({ '2026-12': { transfers: [{ id: 'm', src: 'move', fromId: 'a', toId: 's', name: 'x', amount: 10000, out: 10000, in: 10000, outCur: 'LKR', inCur: 'LKR', day: '2026-12-01', date: '2026-12-01T06:30:00.000Z' }] } });
  app.run("state.liquids[1].cur='AUD'; delete state.rates.AUD; removeMove('2026-12','m')");
  assert.match(app.run('said'), /rate is missing/);
});
test('a tick never changes spent, kept, saved, balances or the forecast', () => {
  now('2026-12-15T09:00:00+05:30'); const dec = Array.from({ length: 14 }, (_, i) => cost('2026-12-' + String(i + 1).padStart(2, '0'), 'Demo Cafe', 1000, 'Food', { type: 'One-off' }));
  set({ '2026-11': { expenses: [cost('2026-11-20', 'Test Landlord', 40000, 'Rent'), cost('2026-11-21', 'Test Savings', 30000, 'Savings')] }, '2026-12': { income: [{ id: 'i', type: 'Salary', amount: 200000, day: '2026-12-01', date: '2026-12-01T06:30:00Z' }], expenses: dec } });
  const all = () => app.run("[reportSplit('2026-12'),state.liquids,monthPace()]"), before = all();
  assert.equal(before[2].projected, 40000 + 14000 / 15 * 31);
  app.run("regularCosts().forEach(c=>togglePaid(c.k))"); assert.deepEqual(all(), before); assert.equal(free(), 100000);
});
