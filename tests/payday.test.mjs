// Payday, balances you set, waiting texts and the "keep some first" beta. Made-up people and numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './load-app.mjs';
process.env.TZ = 'Asia/Colombo';
const app = loadApp(); app.run('globalThis.sfx=()=>{}; 0');   // sounds live in another script
const at = t => app.run(`globalThis.__D??=Date; __D.now=()=>${Date.parse(t)}; Date=class extends __D{constructor(...a){a.length?super(...a):super(${Date.parse(t)})}}; 0`);
const sal = (day, amount = 200000, type = 'Salary') => ({ id: 's' + day, name: 'Salary', type, amount, date: day + 'T12:00:00+05:30', day });
const setup = ({ now, income = [], expenses = [], cash = 300000, extra = {} }) => {
  at(now); const months = {}; const put = (f, e) => { const m = months[e.day.slice(0, 7)] ??= { expenses: [], income: [] }; m[f].push(e); };
  [sal('2026-10-01'), sal('2026-11-01'), sal('2026-12-01'), ...income].forEach(e => put('income', e)); expenses.forEach(e => put('expenses', e));
  app.setState({ months, liquids: [{ id: 'a', name: 'Test Bank', cur: 'LKR', amount: cash }, { id: 'b', name: 'Test Pot', cur: 'LKR', amount: 0 }], quickAcct: 'a', goals: [], ...extra });
  app.run('smsHeld=[]; toClear={funance_sms:[],funance_inbox:[]}; qlRows=[]; sb=null; sbUser=null; 0');
};
const until = () => app.run('(d=>qlDay(d))(payPeriod().end)'), late = () => app.run('salaryLate()'), p = () => app.run('untilPayday()');
const sms = (id, text, when) => ({ id, text, received_at: new Date(when).toISOString() });
const buy = (shop, n, d, t) => `Dear Cardholder, Purchase at ${shop} LK for LKR ${n} on ${d} ${t} has been authorised on your debit card ending #1234.`;
const texts = l => app.run('smsHeld=' + JSON.stringify(l) + '; 0');

test('salary counts for the payday it belongs to, early, on time or late', () => {
  for (const [now, inc, end, isLate] of [
    ['2026-12-28T10:00', [], '2027-01-01', false],
    ['2026-12-28T10:00', [sal('2026-12-25')], '2027-02-01', false],
    ['2026-12-30T10:00', [sal('2026-12-30')], '2027-02-01', false],
    ['2027-01-01T09:00', [], '2027-02-01', true],
    ['2027-01-01T09:00', [sal('2026-12-25')], '2027-02-01', false],
    ['2027-01-01T18:00', [sal('2027-01-01')], '2027-02-01', false],
    ['2027-01-03T18:00', [sal('2027-01-03')], '2027-02-01', false],
    ['2027-01-08T09:00', [], '2027-02-01', true],
    ['2026-12-28T10:00', [sal('2026-12-28', 20000)], '2027-01-01', false],      // a small bonus is not the salary
    ['2026-12-15T10:00', [], '2027-01-01', false],
  ]) { setup({ now: now + ':00+05:30', income: inc }); assert.deepEqual([until(), late()], [end, isLate], now + ' ' + JSON.stringify(inc.map(x => x.day))); }
});
test('someone who never logged a salary is not nagged for one', () => { at('2027-01-01T09:00:00+05:30'); app.setState({ months: {}, liquids: [{ id: 'a', name: 'T', cur: 'LKR', amount: 5 }] }); assert.equal(late(), false); });

const ride = (day, time, id) => ({ id, name: 'Uber', amount: 1200, category: 'Transport', type: 'One-off', date: new Date(day + 'T' + time + ':00+05:30').toISOString(), day, time, acctId: 'a', acctCur: 'LKR', acctDeduct: 1200 });
const log = t => [{ id: 'l1', date: new Date(t).toISOString(), acctId: 'a', name: 'Test Bank', cur: 'LKR', from: 20000, to: 21200, by: 'you' }];
const cash = () => app.run('state.liquids[0].amount');
test('deleting or editing an entry from before you set the balance leaves it alone', () => {
  const s = () => setup({ now: '2026-12-28T20:00:00+05:30', cash: 21200, expenses: [ride('2026-12-28', '09:00', 'r1')], extra: { balanceLog: log('2026-12-28T18:00:00+05:30') } });
  s(); app.call('removeMonth', 'expenses', 'r1'); assert.equal(cash(), 21200);
  s(); app.run("state.balanceLog=[]"); app.call('removeMonth', 'expenses', 'r1'); assert.equal(cash(), 22400);       // no balance set: refund as before
  s(); app.run("state.months['2026-12'].expenses[0].date=new Date(Date.now()-3e5).toISOString(); state.months['2026-12'].expenses[0].time='19:55'"); app.call('removeMonth', 'expenses', 'r1'); assert.equal(cash(), 22400);
});
test('a cancellation refunds only if it arrived after you set the balance', () => {
  for (const [arrived, want] of [['2026-12-28T19:00:00+05:30', 22400], ['2026-12-28T17:00:00+05:30', 21200]]) {
    setup({ now: '2026-12-28T20:00:00+05:30', cash: 21200, expenses: [ride('2026-12-28', '09:00', 'r1')], extra: { balanceLog: log('2026-12-28T18:00:00+05:30') } });
    app.call('qlRemoveExisting', 'r1', Date.parse(arrived)); assert.equal(cash(), want); }
});
test('a new entry still moves the balance both ways after you set it', () => {
  setup({ now: '2026-12-28T20:00:00+05:30', cash: 21200, extra: { balanceLog: log('2026-12-28T18:00:00+05:30') } });
  app.run("(e=>{applyAcct(e,'a','out');ensureMonth('2026-12').expenses.push(e)})({id:id(),name:'Lunch',amount:500,category:'Food',date:'2026-12-28T06:00:00.000Z',day:'2026-12-28'}); 0"); assert.equal(cash(), 20700);
  app.run("removeMonth('expenses', state.months['2026-12'].expenses[0].id); 0"); assert.equal(cash(), 21200);
});
test('waiting texts come off the payday figure once', () => {
  const now = '2026-12-28T20:00:00+05:30', two = [sms('1', buy('TEST MART', '18,000.00', '28/12/26', '10:00 AM'), '2026-12-28T10:01:00+05:30'), sms('2', buy('TEST MART', '18,000.00', '28/12/26', '10:00 AM'), '2026-12-28T10:01:30+05:30')];
  setup({ now, cash: 22000 }); assert.equal(p().free, 22000);
  texts(two); assert.equal(p().free, 4000); assert.equal(app.run('qlRows.length'), 0);                            // read, never logged
  setup({ now, cash: 22000, expenses: [{ ...ride('2026-12-28', '10:00', 'x'), name: 'Test Mart', amount: 18000 }] }); texts(two.slice(0, 1)); assert.equal(p().free, 22000);
  setup({ now, cash: 4000, extra: { balanceLog: log('2026-12-28T18:00:00+05:30') } }); texts(two.slice(0, 1)); assert.equal(p().free, 4000);   // the balance you typed already has it
});
test('adding old texts after setting the balance logs them and leaves the balance', () => {
  setup({ now: '2026-12-28T20:00:00+05:30', cash: 4000, extra: { balanceLog: log('2026-12-28T18:00:00+05:30') } });
  app.run('qlParse(' + JSON.stringify([{ id: '1', day: '2026-12-28', at: '2026-12-28T04:31:00Z', text: buy('TEST MART', '18,000.00', '28/12/26', '10:00 AM') }, { id: '2', day: '2026-12-28', at: '2026-12-28T13:31:00Z', text: buy('TEST CAFE', '500.00', '28/12/26', '07:00 PM') }]) + '); qlCommit(); 0');
  assert.equal(app.run("state.months['2026-12'].expenses.length"), 2); assert.equal(cash(), 3500);
  app.run("removeMonth('expenses', state.months['2026-12'].expenses.find(e=>e.amount===18000).id); 0"); assert.equal(cash(), 3500);
});
test('a waiting ride and its cancellation take nothing off', () => {
  setup({ now: '2026-12-28T20:00:00+05:30', cash: 22000 });
  texts([sms('1', buy('UBER 852', '6,000.00', '28/12/26', '10:00 AM'), '2026-12-28T10:01:00+05:30'), sms('2', 'YOUR TRANSACTION AT UBER 852 LK ON YOUR DEBIT CARD ENDING #1234 HAS BEEN CANCELLED', '2026-12-28T10:20:00+05:30')]);
  assert.equal(p().free, 22000);
});
test('a big deposit near payday is offered as Salary, a small one is not', () => {
  setup({ now: '2027-01-01T10:00:00+05:30', cash: 6000 });
  const flow = n => app.run(`qlRead(['LKR ${n} credited to A/c 1234'], [{id:'1',day:'2027-01-01',at:'2027-01-01T03:00:00Z'}]); qlRows.map(r=>r.flow)`);
  assert.deepEqual(flow('200,000.00'), ['salary']); assert.deepEqual(flow('5,000.00'), ['transfer']);
  setup({ now: '2027-01-01T10:00:00+05:30', income: [sal('2027-01-01')] }); assert.deepEqual(flow('200,000.00'), ['transfer']);
});
test('the bank\'s "Credit for" text is read, and near payday it is offered as Salary', () => {
  setup({ now: '2026-12-30T15:00:00+05:30', cash: 6000 }); const text = 'Credit for Rs. 200,000.00 to 1234567890 at 14:14 at DIGITAL BANKING DIVISION';
  const r = app.call('parseComBankSMS', text, '2026-12-30'); assert.deepEqual([r.type, r.amount, r.date, r.time, r.merchant], ['transfer', 200000, '2026-12-30', '14:14', 'Deposit · Digital Banking Division']);
  assert.ok(!r.merchant.includes('1234567890'));
  assert.equal(app.call('parseComBankSMS', 'Credit for Rs. 5,000.00 to 1234567890', '2026-12-30').amount, 5000);
  app.run('qlParse(' + JSON.stringify([{ id: '1', day: '2026-12-30', at: '2026-12-30T08:45:00Z', text }]) + '); 0'); assert.deepEqual(app.run('qlRows.map(r=>r.flow)'), ['salary']);
  app.run('qlCommit(); 0'); assert.equal(cash(), 206000); assert.equal(app.run('salaries()[0].amount'), 200000); assert.equal(until(), '2027-02-01');
  assert.equal(app.run("qlSplit('Credit for Rs. 1.00 to 1 at 10:00 at X\\nCredit for Rs. 2.00 to 1 at 11:00 at X').length"), 2);
});
test('a ride from before you set the balance, cancelled after it, is refunded from one batch', () => {
  const two = [{ id: '1', day: '2026-12-28', at: '2026-12-28T04:31:00Z', text: buy('UBER 852', '6,000.00', '28/12/26', '10:00 AM') }, { id: '2', day: '2026-12-28', at: '2026-12-28T07:30:00Z', text: 'YOUR TRANSACTION AT UBER 852 LK ON YOUR DEBIT CARD ENDING #1234 HAS BEEN CANCELLED' }];
  setup({ now: '2026-12-28T20:00:00+05:30', cash: 14000, extra: { balanceLog: log('2026-12-28T12:00:00+05:30') } });
  app.run('qlParse(' + JSON.stringify(two) + '); qlCommit(); 0'); assert.equal(cash(), 20000);
});
test('a statement balance takes off what you logged after its last day', () => {
  setup({ now: '2026-12-28T20:00:00+05:30', expenses: [{ ...ride('2026-12-26', '10:00', 'x'), amount: 3000, acctDeduct: 3000 }, ride('2026-12-20', '10:00', 'y')] }); assert.equal(app.call('loggedSince', 'a', '2026-12-24'), -3000);
  app.run("state.liquids[0].amount=9; correctBalance('a', 47000, 'statement', '2026-12-24T18:29:00.000Z'); 0");
  app.call('removeMonth', 'expenses', 'x'); assert.equal(cash(), 50000); app.call('removeMonth', 'expenses', 'y'); assert.equal(cash(), 50000);
});
test('a reversed credit or an advert is not a deposit', () => {
  assert.equal(app.call('parseComBankSMS', 'Credit for Rs. 5,000.00 to 1234567890 has been reversed', '2026-12-30').type, 'void');
  assert.equal(app.call('parseComBankSMS', 'Win a credit for Rs. 5,000.00 today', '2026-12-30'), null);
});
const seetu = { id: 'k', name: 'Test seetu', amount: 50000, category: 'Savings', type: 'Recurring', date: '2026-12-05T06:30:00Z', day: '2026-12-05' };
const hnb = (n, dir, d, t, why) => `LKR ${n} ${dir} to Ac No:00100XXXXX00 on ${d} ${t}:00 Reason:${why} Bal:LKR 5.00`;
test('a seetu that passes through another bank is counted once, at every stage', () => {
  setup({ now: '2027-01-02T20:00:00+05:30', cash: 200000, income: [sal('2027-01-01')], expenses: [seetu] }); app.run("state.liquids[1].name='HNB Test'; 0");
  assert.equal(p().free, 150000);
  const add = (id, day, at, text) => app.run('qlParse(' + JSON.stringify([{ id, day, at, text }]) + '); 0');
  add('1', '2027-01-02', '2027-01-02T10:00:00Z', hnb('50,000.00', 'credited', '02/01/27', '15:30', 'transfer')); assert.deepEqual(app.run('qlRows.map(r=>r.flow)'), ['move']);
  app.run('qlCommit(); 0'); assert.deepEqual(app.run('state.liquids.map(a=>a.amount)'), [150000, 50000]); assert.equal(p().free, 150000);
  app.run("state.categories.includes('Savings')||state.categories.push('Savings'); 0");
  add('2', '2027-01-02', '2027-01-02T12:00:00Z', hnb('50,000.00', 'debited', '02/01/27', '17:30', 'seetu')); app.run("qlRows[0].cat='Savings'; qlCommit(); 0");
  assert.deepEqual(app.run('state.liquids.map(a=>a.amount)'), [150000, 0]); assert.equal(p().free, 150000); assert.equal(p().due, 0);
});
test('deleting a move made from a text puts both accounts back', () => {
  setup({ now: '2027-01-02T20:00:00+05:30', cash: 200000 }); app.run("state.liquids[1].name='HNB Test'; qlParse([{id:'1',day:'2027-01-02',at:'2027-01-02T10:00:00Z',text:" + JSON.stringify(hnb('50,000.00', 'credited', '02/01/27', '15:30', 'transfer')) + "}]); qlCommit(); removeMove('2027-01', state.months['2027-01'].transfers[0].id); 0");
  assert.deepEqual(app.run('state.liquids.map(a=>a.amount)'), [200000, 0]);
});
const step = () => (x => x && [x.step, x.key])(app.run('planStep()'));
test('keep some first: asks before payday, waits for salary, then asks you to move it', () => {
  const plan = { plan: { months: { '2027-01': { keep: 20000, what: 'Test trip' } } } };
  setup({ now: '2026-12-20T10:00:00+05:30' }); assert.equal(step(), null);
  setup({ now: '2026-12-29T10:00:00+05:30' }); assert.deepEqual(step(), ['ask', '2027-01']);
  setup({ now: '2026-12-29T10:00:00+05:30', extra: plan }); assert.deepEqual(step(), ['set', '2027-01']); assert.equal(p().keep, 0);
  setup({ now: '2027-01-01T10:00:00+05:30', extra: plan }); assert.deepEqual(step(), ['set', '2027-01']);
  setup({ now: '2027-01-01T10:00:00+05:30', income: [sal('2027-01-01')], extra: plan }); assert.deepEqual(step(), ['move', '2027-01']); assert.equal(p().free, 280000);
  setup({ now: '2026-12-30T10:00:00+05:30', income: [sal('2026-12-30')], extra: plan }); assert.deepEqual(step(), ['move', '2027-01']);
  setup({ now: '2026-12-29T10:00:00+05:30', extra: { plan: { months: { '2027-01': { skip: true } } } } }); assert.equal(step(), null);
  setup({ now: '2026-12-29T10:00:00+05:30', extra: { plan: { off: true, months: {} } } }); assert.equal(step(), null);
});
test('moving it once changes both accounts, the goal and the figure once', () => {
  setup({ now: '2027-01-01T10:00:00+05:30', income: [sal('2027-01-01')], extra: { goals: [{ id: 'g', name: 'Test Trip', target: 50000, saved: 5000 }], plan: { months: { '2027-01': { keep: 20000, what: 'test trip' } } } } });
  app.run("(o=>{document.getElementById=k=>k==='planTo'?{value:'b'}:o(k)})(document.getElementById.bind(document)); planDone('2027-01'); 0");
  assert.deepEqual(app.run('state.liquids.map(a=>a.amount)'), [280000, 20000]); assert.equal(app.run('state.goals[0].saved'), 25000);
  assert.equal(p().free, 280000); assert.deepEqual(step(), ['done', '2027-01']);
});
test('a kept plan never counts as your regular saving', () => {
  setup({ now: '2027-01-02T10:00:00+05:30', income: [sal('2027-01-01')], expenses: [{ id: 'k', name: 'Test Pot saving', amount: 50000, category: 'Savings', type: 'Recurring', date: '2026-12-10T06:30:00Z', day: '2026-12-10' }] });
  app.run("state.liquids[1].savings=true; ensureMonth('2027-01').transfers=[{id:'t',src:'move',plan:true,amount:20000,fromId:'a',toId:'b',out:20000,in:20000,date:'2027-01-02T04:30:00Z',day:'2027-01-02'}]; 0");
  assert.equal(p().due, 50000);
});
test('a hostile backup cannot put anything strange in the plan', () => {
  const d = app.call('checkBackup', { months: {}, plan: { off: 'x', months: { '2027-01': { keep: '900', what: ['a'], moved: 'nope' }, bad: { keep: 1 }, '2027-02': { keep: -5 }, '2027-03': { skip: true, keep: 4 } } } });
  assert.deepEqual(d.plan, { months: { '2027-01': { keep: 900, what: '' }, '2027-03': { skip: true } } });
});
test('one fridge does not become a month of fridges', () => {
  const src = app.run('drawMonthInsights.toString()'); assert.match(src, /once\+\(nowC\[c\]-once\)\*scale/);
});
