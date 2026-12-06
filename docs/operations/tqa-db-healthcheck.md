# TQA database activity check

GitHub Actions schedules a read at 01:37, 09:37 and 17:37 UTC (subject to runner delays). It uses the existing TQA public key and checks for one fixed synthetic row in the Data API of project `jdoypblyvhrljqiadzgq`. The check fails on permission denial, an empty result, a redirect or a non-2xx response. It never queries horse records or prints response bodies. The probe does not verify trainer sign-in or app behavior.

## Rollout

1. Confirm the project is active and apply only [healthcheck_probe.sql](../../supabase/healthcheck_probe.sql) in that project. It creates one constrained synthetic row, enables RLS, and grants anonymous read access only to its probe column. No training table permissions change. There are no new credentials or app records.
2. Run `node --test scripts/tqa-*.test.mjs`. With the existing public frontend configuration in the environment, run `node scripts/tqa-db-healthcheck.mjs` and require the synthetic-row success message. Never print the configuration or error responses.
3. Publish the workflow script change, then manually dispatch `tqa-db-healthcheck.yml` on main and verify its logs. Later verify a scheduled run actually executes, rather than just checking a green job badge.
4. Check Supabase usage over the next week. A successful read proves a query worked; it does not prove Supabase counts it for inactivity or guarantee the free project won't pause. For a paused project, use the dashboard's Resume project control.

Roll back the workflow script before removing the dedicated probe table. Do not relax anonymous access to any training table. See [Supabase's free project guidance](https://supabase.com/docs/guides/platform/free-project-pausing).
