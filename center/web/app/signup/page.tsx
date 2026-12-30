import type { Metadata } from "next";
import { AuthShell } from "@/components/AuthShell";
import { SignupForm } from "./SignupForm";

export const metadata: Metadata = { title: "Create account" };

export default function Page() {
  return (
    <AuthShell title="Create account." subtitle="Join the GizmoCare operations team.">
      <SignupForm />
    </AuthShell>
  );
}
