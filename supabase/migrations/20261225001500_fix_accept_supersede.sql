-- Fix: accepting a quotation while another version of the same opportunity is approved or sent failed with
-- "quotation status sent -> superseded is not allowed here". The guard's decision flag named only the
-- accepted quotation, so superseding the other versions was rejected. Each superseded row now gets its own flag.
create or replace function public.accept_quotation(p_id uuid, p_evidence text) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.quotations; v_items jsonb; v_other uuid;
begin
  select * into v from public.quotations where id = p_id for update;
  if not found or not app.can_write_opportunity(v.opportunity_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status not in ('approved', 'sent') then raise exception 'only an approved or sent quotation can be accepted' using errcode = '22023'; end if;
  if length(coalesce(trim(p_evidence), '')) = 0 then raise exception 'record how the client accepted (email, signed copy, call)' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'description', description, 'service_id', service_id,
           'pricing_model', pricing_model, 'quantity', quantity, 'unit_label', unit_label, 'unit_price', unit_price,
           'discount', discount, 'complimentary', complimentary, 'line_total', line_total) order by position, created_at), '[]'::jsonb)
    into v_items from public.quotation_items where quotation_id = p_id;
  perform set_config('nexora.quote_decision', p_id::text, true);
  update public.quotations set status = 'accepted', accepted_at = now(), acceptance_evidence = p_evidence,
    snapshot = jsonb_build_object('number', v.number, 'version', v.version, 'currency', v.currency, 'valid_until', v.valid_until,
      'terms', v.terms, 'tax_label', v.tax_label, 'tax_percent', v.tax_percent, 'subtotal', v.subtotal,
      'discount_total', v.discount_total, 'tax_amount', v.tax_amount, 'total', v.total, 'items', v_items,
      'brd_version_id', v.brd_version_id, 'accepted_at', now())
   where id = p_id;
  for v_other in select id from public.quotations
                  where opportunity_id = v.opportunity_id and id <> p_id and status in ('approved', 'sent') for update loop
    perform set_config('nexora.quote_decision', v_other::text, true);
    update public.quotations set status = 'superseded' where id = v_other;
  end loop;
  perform set_config('nexora.quote_decision', '', true);
  perform app.log_audit('quotation_accepted', 'quotations', p_id::text, jsonb_build_object('total', v.total));
end $$;
revoke execute on function public.accept_quotation(uuid, text) from public, anon;
grant execute on function public.accept_quotation(uuid, text) to authenticated;
