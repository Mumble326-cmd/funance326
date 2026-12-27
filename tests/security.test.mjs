// Security checks that need no browser. Everything here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, read } from './load-app.mjs';

const app = loadApp();
// The function's own two checks, pulled out of the file that ships.
const src = read('supabase/functions/sms/index.ts');
const keeps = new Function(src.slice(src.indexOf('const ALERTS'), src.indexOf('const MAX_WAITING')).replaceAll('(t: string)', '(t)') + ';return t=>isAlert(t)&&!givesCode(t)')();
const began = 'Your transaction at TEST SHOP for LKR 500.00 has been initiated. ';

const CODES = ['Use 482913 to authorise.', 'Enter 482913 to approve.', 'Please enter 4829 to continue.', 'Use 482 913 to confirm.', 'Use 482-913.',
  'To approve, key in 482913.', '482913 to authorise this payment.', 'Your OTP is 482913', 'Your code is 482913'];
const REAL = [
  'Dear Cardholder, Purchase at TEST CAFE COLOMBO 05 LK for LKR 2,060.50 on 05/03/26 01:08 PM has been authorised on your debit card ending #0000.',
  'Purchase at TEST CAFE for LKR 500000.00 on 05/03/26 has been authorised. Ref 482913. Call 1234 to confirm.',
  'Purchase at TEST CAFE for LKR 500.00 on 05/03/26 has been authorised. Call 0110000000 to confirm if this was not you.',
  'Purchase at USE 1234 STORE for LKR 500.00 on 05/03/26 has been authorised on your card ending #0000.',
  'Purchase at TEST CAFE for LKR 500.00 on 05/03/26 has been authorised. Use 482913 as your reference.',
  'Purchase at TEST CAFE for LKR 500.00 on 05/03/26 has been authorised. Reference 482913 to verify with the shop.',
  'YOUR TRANSACTION AT TEST CABS ON YOUR DEBIT CARD ENDING #0000 HAS BEEN CANCELLED',
  'Cash withdrawal LKR 10,000.00 at TEST ATM on 01/01/26 10:00 AM using card ending #0000',
  'CRM Deposit at 10:00 for Rs. 5,000.00',
  'LKR 5,000.00 credited to A/c 000000001234 ref 482913',
];
for (const t of CODES) test('code is never kept: ' + t, () => {
  assert.equal(app.call('givesCode', began + t), true);
  assert.equal(keeps(began + t), false);
});
for (const t of REAL) test('real alert still gets through: ' + t.slice(0, 60), () => {
  assert.equal(app.call('givesCode', t), false);
  assert.equal(keeps(t), true);
});
