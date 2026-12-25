"use client";
import * as A from "@/app/(app)/referrals/actions";
import { Msg, f, formObj, useAction } from "@/components/sales/sales-forms";
import { Button, Field, Input, Select } from "@/components/ui";

export function PartnerForm() {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.savePartnerAction(o), () => form.reset(), "Partner added."); }}>
      <Field label="Code" error={f(error, "code")} hint="Shared by the partner, e.g. RAVI-01"><Input name="code" required className="w-36 uppercase" /></Field>
      <Field label="Name" error={f(error, "name")}><Input name="name" required /></Field>
      <Field label="Organisation"><Input name="organisation" /></Field>
      <Field label="Email" error={f(error, "email")}><Input name="email" type="email" /></Field>
      <Field label="Phone"><Input name="phone" /></Field>
      <Button disabled={pending}>Add partner</Button>
      <div className="w-full"><Msg error={error} done={done} /></div>
    </form>
  );
}

export function ReferralSettingsForm({ s }: { s: { points_per_referral: number; points_per_conversion: number; release_condition: string } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.saveReferralSettingsAction(o), undefined, "Saved."); }}>
      <Field label="Points per referred lead" error={f(error, "points_per_referral")}><Input name="points_per_referral" type="number" min={0} defaultValue={s.points_per_referral} className="w-28" /></Field>
      <Field label="Points when it converts" error={f(error, "points_per_conversion")}><Input name="points_per_conversion" type="number" min={0} defaultValue={s.points_per_conversion} className="w-28" /></Field>
      <Field label="Release conversion points after"><Select name="release_condition" defaultValue={s.release_condition}>
        <option value="first_invoice_paid">the client&apos;s first invoice is fully paid</option>
        <option value="first_payment_received">the client&apos;s first payment is recorded</option>
      </Select></Field>
      <Button disabled={pending}>Save</Button>
      <div className="w-full"><Msg error={error} done={done} /></div>
    </form>
  );
}

export function AttributeForm({ leadId }: { leadId: string }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.attributeReferralAction({ ...o, lead_id: leadId }), undefined, "Attributed."); }}>
      <Field label="Referral partner code" error={f(error, "code")}><Input name="code" required className="w-40 uppercase" /></Field>
      <Button disabled={pending} variant="secondary">Attribute</Button>
      <div className="w-full"><Msg error={error} done={done} /></div>
    </form>
  );
}

export function VoidReferralForm({ id }: { id: string }) {
  const { pending, error, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-1" onSubmit={(e) => { const o = formObj(e); run(() => A.voidReferralAction({ ...o, id })); }}>
      <Input name="reason" placeholder="Reason to void" className="w-44" required minLength={5} />
      <Button variant="ghost" disabled={pending}>Void</Button>
      <Msg error={error} />
    </form>
  );
}

export function RedeemForm({ partners }: { partners: { id: string; label: string; balance: number }[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.redeemPointsAction(o), () => form.reset(), "Reward recorded."); }}>
      <Field label="Partner"><Select name="partner_id" required>{partners.map((p) => <option key={p.id} value={p.id}>{p.label} ({p.balance} pts)</option>)}</Select></Field>
      <Field label="Points" error={f(error, "points")}><Input name="points" type="number" min={1} required className="w-24" /></Field>
      <Field label="Reward given" error={f(error, "note")}><Input name="note" required placeholder="e.g. Gift voucher, ref 123" /></Field>
      <Button disabled={pending}>Record reward</Button>
      <div className="w-full"><Msg error={error} done={done} /></div>
    </form>
  );
}
