"use client";
import { useActionState } from "react";
import { signIn, requestPasswordReset, setPassword, type FormState } from "@/server/auth/actions";
import { Alert, Button, Field, Input } from "@/components/ui";

export function SignInForm({ next, notice }: { next?: string; notice?: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(signIn, {});
  return (
    <form action={action} className="space-y-4">
      {notice && <Alert tone="warn">{notice}</Alert>}
      {state.error && <Alert tone="error">{state.error}</Alert>}
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="username" required /></Field>
      <Field label="Password" htmlFor="password"><Input id="password" name="password" type="password" autoComplete="current-password" required /></Field>
      <Button type="submit" disabled={pending} className="w-full">{pending ? "Signing in…" : "Sign in"}</Button>
      <p className="text-center text-sm"><a className="underline" href="/forgot-password">Forgot password?</a></p>
      <p className="text-center text-xs text-muted">Access is by invitation only.</p>
    </form>
  );
}

export function ForgotForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(requestPasswordReset, {});
  return (
    <form action={action} className="space-y-4">
      {state.error && <Alert tone="error">{state.error}</Alert>}
      {state.message && <Alert tone="success">{state.message}</Alert>}
      <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" required /></Field>
      <Button type="submit" disabled={pending} className="w-full">Send reset link</Button>
      <p className="text-center text-sm"><a className="underline" href="/login">Back to sign in</a></p>
    </form>
  );
}

export function SetPasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(setPassword, {});
  return (
    <form action={action} className="space-y-4">
      {state.error && <Alert tone="error">{state.error}</Alert>}
      <Field label="New password" htmlFor="password" hint="At least 12 characters.">
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={12} required />
      </Field>
      <Field label="Confirm password" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required /></Field>
      <Button type="submit" disabled={pending} className="w-full">Save password</Button>
    </form>
  );
}
