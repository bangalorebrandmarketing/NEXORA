import { ForgotForm } from "@/components/auth-forms";
export const metadata = { title: "Reset password" };
export default function Page() {
  return (<><h1 className="mb-4 font-display text-xl font-semibold">Reset your password</h1><ForgotForm /></>);
}
