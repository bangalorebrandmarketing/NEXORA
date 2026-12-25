-- Initial role-permission matrix and lead sources. Both are configurable
-- afterwards (Settings > Roles, Settings > Lead sources); this only seeds
-- the defaults from the specification. See docs/ROLE_PERMISSION_MATRIX.md.

insert into public.lead_sources (code, name, default_priority, capture_method, sort_order) values
  ('referral', 'Referral', 1, 'Partner code, referral form or manual entry', 10),
  ('meta', 'Meta Lead Ads', 2, 'Meta Lead Ads webhook', 20),
  ('google', 'Google', 3, 'Google Ads / website / import', 30),
  ('whatsapp', 'WhatsApp', 4, 'WhatsApp Business Platform webhook', 40),
  ('website', 'BBM website', 4, 'BBM enquiry form', 50),
  ('manual', 'Manual entry', 5, 'User entry', 60),
  ('import', 'CSV/XLSX import', 5, 'Bulk import (batch retained)', 70),
  ('other', 'Other', 6, 'Future / manual', 80)
on conflict (code) do nothing;

with matrix(role, permissions) as (values
  ('super_admin'::public.app_role, array[
    'users.read','users.manage','roles.manage','settings.manage','audit.read',
    'leads.read_all','leads.read_assigned','leads.write','leads.assign','leads.qualify','leads.import','leads.merge',
    'calls.write','clients.read_all','clients.read_assigned','clients.write',
    'sales.read','sales.write','brd.approve','quotes.approve','services.read','services.write','pricing.internal',
    'engagements.read_all','engagements.read_assigned','engagements.write','engagements.approve',
    'tasks.read_all','tasks.read_assigned','tasks.write','people.read','people.write','people.costs',
    'timesheets.write_own','timesheets.approve','documents.read','documents.write','documents.approve',
    'finance.read','finance.write','payments.reconcile','comms.draft','comms.approve','comms.send',
    'integrations.read','integrations.manage','ai.use','referrals.manage','reports.read','tools.manage']),
  ('admin', array[
    'users.read','users.manage','settings.manage','audit.read',
    'leads.read_all','leads.read_assigned','leads.write','leads.assign','leads.qualify','leads.import','leads.merge',
    'calls.write','clients.read_all','clients.read_assigned','clients.write',
    'sales.read','sales.write','brd.approve','quotes.approve','services.read','services.write','pricing.internal',
    'engagements.read_all','engagements.read_assigned','engagements.write','engagements.approve',
    'tasks.read_all','tasks.read_assigned','tasks.write','people.read','people.write','people.costs',
    'timesheets.write_own','timesheets.approve','documents.read','documents.write','documents.approve',
    'finance.read','comms.draft','comms.approve','comms.send',
    'integrations.read','integrations.manage','ai.use','referrals.manage','reports.read','tools.manage']),
  ('business_development', array[
    'leads.read_assigned','leads.write','leads.qualify','leads.import',
    'calls.write','clients.read_assigned','sales.read','sales.write','services.read',
    'documents.read','documents.write','comms.draft','ai.use','timesheets.write_own','reports.read']),
  ('project_manager', array[
    'clients.read_assigned','services.read','engagements.read_assigned','engagements.write',
    'tasks.read_all','tasks.read_assigned','tasks.write','people.read','timesheets.write_own','timesheets.approve',
    'documents.read','documents.write','comms.draft','ai.use','reports.read','calls.write']),
  ('employee', array[
    'tasks.read_assigned','timesheets.write_own','documents.read']),
  ('finance', array[
    'clients.read_all','services.read','pricing.internal','engagements.read_all','people.read','people.costs',
    'finance.read','finance.write','payments.reconcile','documents.read','documents.write',
    'comms.draft','reports.read','tools.manage','timesheets.write_own']),
  ('client', array['client_portal.read'])
)
insert into public.role_permissions (role, permission)
select m.role, unnest(m.permissions) from matrix m
on conflict do nothing;
