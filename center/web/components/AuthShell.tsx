import type { ReactNode } from "react";
import { AuthSplit } from "@gizmocare/auth-ui";

const STEPS = [
  { name: "Booked", text: "Assign timer starts" },
  { name: "Assigned", text: "Vendor or in-house" },
  { name: "Repaired", text: "At home or workshop" },
  { name: "Paid", text: "Bill with warranty" },
];

/** The layout of every logged-out Center page: the form card on one side, the orange panel with animated cards on the other. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <AuthSplit
      brandSub="Center"
      badge="Four repair services, one team"
      headline="Every repair request, matched to the right technician."
      text="Review new leads, transfer them to verified vendors or take them in-house, before the timer runs out."
      steps={STEPS}
      title={title}
      subtitle={subtitle}
      homeHref="/login"
      footer="GizmoCare operations · Bengaluru · For team members only"
    >
      {children}
    </AuthSplit>
  );
}
