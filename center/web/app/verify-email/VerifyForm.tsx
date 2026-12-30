"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { verifyEmailSchema } from "@gizmocare/shared";
import { FormError } from "@/components/ui/form";
import { useAuthForm } from "@/lib/auth-form";

// the token is after "#" in the link, which only the browser can read
const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

/** A button, not automatic: mail scanners that open links mustn't confirm anything. */
export function VerifyForm() {
  const token = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => "");
  const [done, setDone] = useState(false);
  const { onSubmit, busy, error } = useAuthForm("/auth/staff/verify-email", verifyEmailSchema, () => setDone(true), { token });

  if (done) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-tint-line bg-tint p-5">
        <p className="font-medium">Email confirmed</p>
        <p className="text-[15px] text-body">Your account is ready. You can log in now.</p>
        <Link href="/login" className="font-medium text-brand-text">
          Back to log in
        </Link>
      </div>
    );
  }
  if (!token) {
    return (
      <p className="text-[15px] text-body">
        Open this page from the link in your email, or{" "}
        <Link href="/signup" className="font-medium text-brand-text">
          create the account again
        </Link>{" "}
        to get a new one.
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <FormError message={error} />
      <button type="submit" disabled={busy} className="btn-brand cursor-pointer rounded-[14px] p-3.5 text-base font-medium disabled:cursor-wait disabled:opacity-70">
        {busy ? "Confirming…" : "Confirm my email"}
      </button>
      <p className="text-[14px] text-muted">
        <Link href="/login" className="font-medium text-brand-text">
          Back to log in
        </Link>
      </p>
    </form>
  );
}
