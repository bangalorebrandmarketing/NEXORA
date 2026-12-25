-- Private Supabase Storage buckets, object policies and document metadata.
-- No bucket is public. Browsers get short-lived signed URLs from the server
-- after a permission check; client-portal users never read buckets directly.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('company-documents', 'company-documents', false, 26214400, null),
  ('client-documents', 'client-documents', false, 52428800, null),
  ('commercial-documents', 'commercial-documents', false, 26214400,
    array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  ('financial-documents', 'financial-documents', false, 26214400,
    array['application/pdf', 'image/png', 'image/jpeg', 'text/csv',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('project-assets', 'project-assets', false, 524288000, null),
  ('deliverables', 'deliverables', false, 524288000, null),
  ('reports', 'reports', false, 52428800, null),
  ('email-attachments', 'email-attachments', false, 26214400, null),
  ('imports', 'imports', false, 5242880,
    array['text/csv', 'text/plain', 'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('whatsapp-media', 'whatsapp-media', false, 104857600, null)
on conflict (id) do nothing;

-- Paths for client-scoped buckets: clients/{client_id}/{folder}/...
create or replace function app.path_client_id(p_name text) returns uuid
language plpgsql immutable as $$
declare parts text[] := string_to_array(p_name, '/');
begin
  if array_length(parts, 1) >= 3 and parts[1] = 'clients'
     and parts[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return parts[2]::uuid;
  end if;
  return null;
end $$;
grant execute on function app.path_client_id(text) to authenticated, service_role;

create policy nexora_company_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'company-documents' and app.is_staff() and app.has_permission('documents.read'));
create policy nexora_company_docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'company-documents' and app.has_permission('documents.write'));

create policy nexora_client_scoped_read on storage.objects for select to authenticated
  using (bucket_id in ('client-documents', 'commercial-documents', 'project-assets', 'deliverables', 'reports')
    and app.is_staff() and app.has_permission('documents.read')
    and app.path_client_id(name) is not null and app.can_read_client(app.path_client_id(name)));
create policy nexora_client_scoped_write on storage.objects for insert to authenticated
  with check (bucket_id in ('client-documents', 'commercial-documents', 'project-assets', 'deliverables', 'reports')
    and app.is_staff() and app.has_permission('documents.write')
    and app.path_client_id(name) is not null and app.can_read_client(app.path_client_id(name)));

create policy nexora_financial_read on storage.objects for select to authenticated
  using (bucket_id = 'financial-documents' and app.has_permission('finance.read'));
create policy nexora_financial_write on storage.objects for insert to authenticated
  with check (bucket_id = 'financial-documents' and app.has_permission('finance.write'));

create policy nexora_email_attachments_rw on storage.objects for select to authenticated
  using (bucket_id = 'email-attachments' and app.has_permission('comms.draft'));
create policy nexora_email_attachments_write on storage.objects for insert to authenticated
  with check (bucket_id = 'email-attachments' and app.has_permission('comms.draft'));

create policy nexora_imports_read on storage.objects for select to authenticated
  using (bucket_id = 'imports' and app.has_permission('leads.import'));
create policy nexora_imports_write on storage.objects for insert to authenticated
  with check (bucket_id = 'imports' and app.has_permission('leads.import'));

create policy nexora_whatsapp_media_read on storage.objects for select to authenticated
  using (bucket_id = 'whatsapp-media' and app.has_permission('leads.read_all'));
-- whatsapp-media is written by the verified webhook handler (service role) only.
-- No update/delete policies: files are versioned by new objects, never overwritten.

-- ---------------------------------------------------------------- document metadata
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 300),
  category text not null check (category in (
    'client_details', 'proposal', 'quotation', 'brd', 'agreement', 'signature_evidence', 'invoice', 'receipt',
    'payment_evidence', 'client_asset', 'project_planning', 'working_file', 'approval', 'final_deliverable',
    'report', 'handover', 'change_request', 'retainer_period', 'company_profile', 'legal_entity', 'template',
    'portfolio', 'credential_reference', 'email_attachment', 'import', 'other')),
  client_id uuid references public.clients(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'in_review', 'approved', 'final', 'superseded', 'archived')),
  confidentiality text not null default 'internal' check (confidentiality in ('internal', 'restricted', 'client_visible')),
  current_version_no int not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index documents_client on public.documents (client_id, category);
create trigger documents_updated_at before update on public.documents
  for each row execute function app.set_updated_at();
create trigger documents_audit after insert or update on public.documents
  for each row execute function app.audit_row('status', 'confidentiality', 'current_version_no', 'client_id', 'category');

create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete restrict,
  version_no int not null check (version_no >= 1),
  bucket text not null,
  object_path text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  scan_status text not null default 'not_scanned' check (scan_status in ('not_scanned', 'clean', 'infected', 'error')),
  uploaded_by uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now(),
  unique (document_id, version_no),
  unique (bucket, object_path)
);

-- Versions are immutable records of a stored file.
create or replace function app.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception '% rows are immutable', tg_table_name using errcode = '42501';
end $$;
create trigger document_versions_immutable before update or delete on public.document_versions
  for each row execute function app.forbid_change();

create or replace function app.document_version_added() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.documents set current_version_no = greatest(current_version_no, new.version_no) where id = new.document_id;
  perform app.log_audit('document_version_added', 'documents', new.document_id::text,
    jsonb_build_object('version', new.version_no, 'file', new.file_name, 'bucket', new.bucket));
  return new;
end $$;
create trigger document_versions_added after insert on public.document_versions
  for each row execute function app.document_version_added();

create or replace function app.can_read_document(p_document_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.documents d where d.id = p_document_id and (
      (app.is_staff() and app.has_permission('documents.read')
        and (d.client_id is null or app.can_read_client(d.client_id))
        and (d.category not in ('invoice', 'receipt', 'payment_evidence') or app.has_permission('finance.read')))
      or (d.client_id = app.current_client_id() and d.confidentiality = 'client_visible'
        and d.status in ('approved', 'final'))
    )
  )
$$;
grant execute on function app.can_read_document(uuid) to authenticated, service_role;

alter table public.documents enable row level security;
alter table public.document_versions enable row level security;

create policy documents_select on public.documents for select to authenticated
  using (
    (app.is_staff() and app.has_permission('documents.read')
      and (client_id is null or app.can_read_client(client_id))
      and (category not in ('invoice', 'receipt', 'payment_evidence') or app.has_permission('finance.read')))
    or (client_id = app.current_client_id() and confidentiality = 'client_visible' and status in ('approved', 'final'))
  );
create policy documents_insert on public.documents for insert to authenticated
  with check (app.has_permission('documents.write') and (client_id is null or app.can_read_client(client_id)));
create policy documents_update on public.documents for update to authenticated
  using (app.has_permission('documents.write') and app.is_staff() and (client_id is null or app.can_read_client(client_id)))
  with check (app.has_permission('documents.write') and (status not in ('approved', 'final') or app.has_permission('documents.approve')));

create policy document_versions_select on public.document_versions for select to authenticated
  using (app.can_read_document(document_id));
create policy document_versions_insert on public.document_versions for insert to authenticated
  with check (app.has_permission('documents.write') and app.can_read_document(document_id) and uploaded_by = auth.uid());
