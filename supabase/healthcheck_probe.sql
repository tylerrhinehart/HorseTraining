-- Apply only to the TQA project, before enabling the scheduled probe.
-- This table contains exactly one public, synthetic value and no app data.
begin;
create table public.tqa_healthcheck_probe (
  probe text primary key check (probe = 'tqa-ok-v1')
);
alter table public.tqa_healthcheck_probe enable row level security;
revoke all on table public.tqa_healthcheck_probe from public, anon, authenticated, service_role;
insert into public.tqa_healthcheck_probe (probe) values ('tqa-ok-v1');
grant select (probe) on table public.tqa_healthcheck_probe to anon;
create policy tqa_healthcheck_read_sentinel on public.tqa_healthcheck_probe
  for select to anon using (probe = 'tqa-ok-v1');
notify pgrst, 'reload schema';
commit;
