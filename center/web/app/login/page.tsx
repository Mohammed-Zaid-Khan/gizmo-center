import type { Metadata } from "next";
import { Suspense } from "react";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@gizmocare/shared";
import { AuthShell } from "@/components/AuthShell";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  // Decided on the server: a production build never offers demo logins, and SHOW_DEMO_LOGINS=false hides them in development too.
  const demo = process.env.NODE_ENV === "production" || process.env.SHOW_DEMO_LOGINS === "false" ? undefined : { accounts: DEMO_ACCOUNTS, password: DEMO_PASSWORD };

  return (
    <AuthShell title="Welcome back." subtitle="Log in with your GizmoCare Bengaluru operations account.">
      {/* LoginForm reads ?next= from the URL, so it renders at request time */}
      <Suspense fallback={<div className="h-65 rounded-[20px] bg-card" />}>
        <LoginForm demo={demo} />
      </Suspense>
    </AuthShell>
  );
}
