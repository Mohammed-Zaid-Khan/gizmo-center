import type { Metadata } from "next";
import { AuthShell } from "@/components/AuthShell";
import { ForgotForm } from "./ForgotForm";

export const metadata: Metadata = { title: "Forgot password" };

export default function Page() {
  return (
    <AuthShell title="Forgot password?" subtitle="Enter your work email and we'll send you a reset link.">
      <ForgotForm />
    </AuthShell>
  );
}
