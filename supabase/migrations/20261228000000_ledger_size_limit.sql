-- Sign-up is open, so one stranger's giant ledger could fill the database everyone shares.
-- 8 MB leaves room: ten made-up years at 150 entries a month came to about 5.3 MB.
-- Check first that nothing is over it:  select max(octet_length(data::text)) from public.ledgers;
-- A ledger over the limit is refused with error code 23514, and the saved copy stays as it was.
alter table public.ledgers
  add constraint ledgers_data_size check (octet_length(data::text) <= 8000000) not valid;
alter table public.ledgers validate constraint ledgers_data_size;
