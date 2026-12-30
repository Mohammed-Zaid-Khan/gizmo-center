import type { Metadata } from "next";
import { AuthShell } from "@/components/AuthShell";
import { ResetForm } from "./ResetForm";

export const metadata: Metadata = { title: "Choose a new password" };

export default function Page() {
  return (
    <AuthShell title="New password." subtitle="You'll be logged out on every device.">
      <ResetForm />
    </AuthShell>
  );
}
