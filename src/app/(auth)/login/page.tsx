import { SignInForm } from "@/components/auth-forms";

export const metadata = { title: "Sign in" };
const NOTICES: Record<string, string> = {
  inactive: "Your account is not active.",
  link: "That link is invalid or has expired. Request a new one.",
};
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const sp = await searchParams;
  return (
    <>
      <h1 className="mb-4 font-display text-xl font-semibold">Sign in</h1>
      <SignInForm next={sp.next} notice={sp.error ? NOTICES[sp.error] : undefined} />
    </>
  );
}
