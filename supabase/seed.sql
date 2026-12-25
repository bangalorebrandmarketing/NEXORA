-- NEXORA ships no demo or sample business data (spec: never replace real functionality with mock data).
-- Reference data that every installation needs (roles and permissions, lead sources, entity types)
-- is created by the migrations themselves, so `supabase db reset` / scripts/db-reset-local.sh produce
-- a ready, empty system. The first super admin is created with scripts/bootstrap-owner.mjs.
select 1;
