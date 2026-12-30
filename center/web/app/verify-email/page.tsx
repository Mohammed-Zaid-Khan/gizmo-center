import type { Metadata } from "next";
import { AuthShell } from "@/components/AuthShell";
import { VerifyForm } from "./VerifyForm";

export const metadata: Metadata = { title: "Confirm your email" };

export default function Page() {
  return (
    <AuthShell title="Confirm your email." subtitle="One click, then you can log in.">
      <VerifyForm />
    </AuthShell>
  );
}
