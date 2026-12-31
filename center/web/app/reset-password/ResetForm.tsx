"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { resetPasswordSchema } from "@gizmocare/shared";
import { FormError, TextField } from "@/components/ui/form";
import { useAuthForm } from "@/lib/auth-form";
import { markPasswordChanged } from "@/lib/password-changed";

/** Seconds before the success screen opens the login page by itself. */
const REDIRECT_AFTER = 5;

// the token is after "#" in the link, which only the browser can read
const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

export function ResetForm() {
  const token = useSyncExternalStore(subscribe, () => window.location.hash.slice(1), () => "");
  const router = useRouter();
  const [done, setDone] = useState(false);
  const [left, setLeft] = useState(REDIRECT_AFTER);
  const { onSubmit, busy, error, fieldErrors } = useAuthForm(
    "/auth/staff/reset-password",
    resetPasswordSchema,
    () => {
      markPasswordChanged(); // the "Forgot password?" tab switches to "you can log in"
      setDone(true);
    },
    { token },
  );

  useEffect(() => {
    if (!done) return;
    if (left <= 0) return router.replace("/login");
    const t = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [done, left, router]);

  if (done) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-tint-line bg-tint p-5">
        <p className="font-medium">Password changed</p>
        <p className="text-[15px] text-body">You can log in with your new password now. Taking you to the login page in {left}s.</p>
        <Link href="/login" replace className="btn-brand rounded-[14px] p-3 text-center text-[15px] font-medium no-underline">
          Log in now
        </Link>
      </div>
    );
  }
  if (!token) {
    return (
      <p className="text-[15px] text-body">
        Open this page from the link in your email, or{" "}
        <Link href="/forgot-password" className="font-medium text-brand-text">
          ask for a new link
        </Link>.
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="New password" name="password" type="password" autoComplete="new-password" errors={fieldErrors} required />
      <TextField label="Confirm new password" name="confirm" type="password" autoComplete="new-password" errors={fieldErrors} required />
      <FormError message={error} />
      <button type="submit" disabled={busy} className="btn-brand mt-1 cursor-pointer rounded-[14px] p-3.5 text-base font-medium disabled:cursor-wait disabled:opacity-70">
        {busy ? "Saving…" : "Change password"}
      </button>
      <p className="text-[14px] text-muted">
        <Link href="/forgot-password" className="font-medium text-brand-text">
          Ask for a new link
        </Link>
      </p>
    </form>
  );
}
