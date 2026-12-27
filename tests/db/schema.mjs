// Builds the database from supabase/ on a throwaway local Postgres and tries to break in.
// Needs Postgres 16 installed. Run:  node --test tests/db/schema.mjs
// It never connects to Supabase: the server it starts listens on a private folder only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, chownSync } from 'node:fs';

const BIN = process.env.PG_BIN || '/usr/lib/postgresql/16/bin', root = new URL('../../', import.meta.url);
const asRoot = process.getuid() === 0, dir = mkdtempSync('/tmp/funance-pg-');
const run = (cmd, args, input) => { const [c, a] = asRoot ? ['runuser', ['-u', 'postgres', '--', cmd, ...args]] : [cmd, args];
  return execFileSync(c, a, { input, encoding: 'utf8', cwd: '/tmp', stdio: ['pipe', 'pipe', 'pipe'] }).trim(); };
const sql = q => run(BIN + '/psql', ['-h', dir, '-d', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], q);
const refused = (q, why) => assert.throws(() => sql(q), e => why.test(e.stderr));
const A = 'aaaaaaaa-0000-0000-0000-000000000001', B = 'bbbbbbbb-0000-0000-0000-000000000002';
const as = (user, q) => `set role authenticated; set request.jwt.claim.sub='${user}'; ${q}`;
const TABLES = ['ledgers', 'funance_inbox', 'funance_sms', 'funance_devices'];
const hash = c => c.repeat(64);

before(() => {
  if (asRoot) chownSync(dir, +execFileSync('id', ['-u', 'postgres']), +execFileSync('id', ['-g', 'postgres']));
  run(BIN + '/initdb', ['-D', dir + '/data', '-A', 'trust', '-U', 'postgres']);
  run(BIN + '/pg_ctl', ['-D', dir + '/data', '-w', '-l', dir + '/log', '-o', `-k ${dir} -c listen_addresses=''`, 'start']);
  // The parts Supabase provides: its roles, its user table, auth.uid(), and its generous default grants.
  sql(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  sql(readFileSync(new URL('supabase/schema.sql', root), 'utf8'));
  for (const f of readdirSync(new URL('supabase/migrations/', root)).sort()) sql(readFileSync(new URL('supabase/migrations/' + f, root), 'utf8'));
  sql(`insert into auth.users values('${A}'),('${B}');
    insert into public.ledgers(user_id,data) values('${A}','{"who":"A"}'),('${B}','{"who":"B"}');
    insert into public.funance_sms(user_id,text) values('${A}','a'),('${B}','b');
    insert into public.funance_inbox(user_id,ref,date,dir,name,amount) values('${A}','r','2026-03-01','out','Test Shop',5),('${B}','r','2026-03-01','out','Test Shop',5);
    insert into public.funance_devices(user_id,token_hash) values('${A}','${hash('a')}'),('${B}','${hash('b')}');`);
});
after(() => { try { run(BIN + '/pg_ctl', ['-D', dir + '/data', '-m', 'immediate', 'stop']); } finally { rmSync(dir, { recursive: true, force: true }); } });

test('row level security is on, and grants are exactly what the app uses', () => {
  assert.equal(sql(`select count(*) from pg_class where relrowsecurity and relnamespace='public'::regnamespace`), '4');
  assert.equal(sql(`select string_agg(table_name||':'||p, ' ' order by table_name) from (select table_name, string_agg(privilege_type,',' order by privilege_type) p
    from information_schema.role_table_grants where grantee='authenticated' and table_schema='public' group by 1) x`),
  'funance_devices:DELETE,INSERT,SELECT funance_inbox:DELETE,SELECT funance_sms:DELETE,SELECT ledgers:INSERT,SELECT,UPDATE');
  assert.equal(sql(`select count(*) from information_schema.role_table_grants where grantee in ('anon','PUBLIC') and table_schema='public'`), '0');
  assert.equal(sql(`select count(*) from pg_policies where roles='{authenticated}'`), '10');
});
for (const t of TABLES) {
  test(t + ': you see your own row and nobody else\'s', () => {
    assert.equal(sql(as(A, `select string_agg(user_id::text,',') from public.${t};`)), A);
    assert.equal(sql(as(A, `select count(*) from public.${t} where user_id='${B}';`)), '0');
    assert.equal(sql(`set role authenticated; select count(*) from public.${t};`), '0');   // a session with no user id
  });
  test(t + ': signed out gets nothing at all', () => {
    for (const q of ['select * from', 'delete from']) refused(`set role anon; ${q} public.${t};`, /permission denied/);
    refused(`set role anon; insert into public.${t}(user_id) values('${A}');`, /permission denied/);
    refused(`set role anon; update public.${t} set user_id='${A}';`, /permission denied/);
  });
}
test('nobody can change or delete another person\'s rows', () => {
  sql(as(A, `update public.ledgers set data='{"who":"hacked"}' where user_id='${B}';`));
  sql(as(A, `update public.ledgers set data='{"who":"everyone"}';`));   // no "where": reads nothing, so only the update rule stands in the way
  assert.equal(sql(`select data->>'who' from public.ledgers where user_id='${B}'`), 'B');
  refused(as(A, `update public.ledgers set user_id='${B}' where user_id='${A}';`), /row-level security/);
  refused(as(A, `insert into public.ledgers(user_id,data) values('${B}','{}') on conflict(user_id) do update set data=excluded.data;`), /row-level security/);
  refused(as(A, 'delete from public.ledgers;'), /permission denied/);
  for (const t of TABLES.slice(1)) {
    sql(as(A, `delete from public.${t} where user_id='${B}';`));
    assert.equal(sql(`select count(*) from public.${t} where user_id='${B}'`), '1', t);
  }
  refused(as(A, `insert into public.funance_devices(user_id,token_hash) values('${B}','${hash('c')}');`), /row-level security/);
  refused(as(A, `insert into public.funance_sms(user_id,text) values('${A}','fake');`), /permission denied/);
  refused(as(A, `insert into public.funance_inbox(user_id,ref,date,dir,name,amount) values('${A}','x','2026-03-01','out','x',1);`), /permission denied/);
});
test('you can save and clear your own things', () => {
  sql(as(A, `insert into public.ledgers(user_id,data) values('${A}','{"who":"A2"}') on conflict(user_id) do update set data=excluded.data;`));
  assert.equal(sql(as(A, `select data->>'who' from public.ledgers;`)), 'A2');
  sql(as(A, 'delete from public.funance_sms; delete from public.funance_inbox; delete from public.funance_devices;'));
  sql(as(A, `insert into public.funance_devices(token_hash) values('${hash('d')}');`));
  assert.equal(sql(`select count(*) from public.funance_sms`), '1');
});
test('a ledger over 8 MB is refused and the saved copy survives', () => {
  const big = n => as(A, `update public.ledgers set data=jsonb_build_object('x',repeat('z',${n}));`);
  sql(big(7900000));
  refused(big(8000001), /ledgers_data_size/);
  assert.equal(sql(`select length(data->>'x') from public.ledgers where user_id='${A}'`), '7900000');
});
test('deleting an account deletes its rows', () => {
  sql(`delete from auth.users where id='${B}'`);
  for (const t of TABLES) assert.equal(sql(`select count(*) from public.${t} where user_id='${B}'`), '0', t);
});
