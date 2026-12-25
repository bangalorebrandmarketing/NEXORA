import { SetPasswordForm } from "@/components/auth-forms";
export const metadata = { title: "Set password" };
export default function Page() {
  return (<><h1 className="mb-4 font-display text-xl font-semibold">Choose a password</h1><SetPasswordForm /></>);
}
