"use client";

import Link from "next/link";
import { useState } from "react";
import { forgotPasswordSchema } from "@gizmocare/shared";
import { FormError, TextField } from "@/components/ui/form";
import { useAuthForm } from "@/lib/auth-form";

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  const { onSubmit, busy, error, fieldErrors } = useAuthForm("/auth/staff/forgot-password", forgotPasswordSchema, () => setSent(true));

  if (sent) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-tint-line bg-tint p-5">
        <p className="font-medium">Check your email</p>
        <p className="text-[15px] text-body">If that email belongs to a team account, a reset link is on its way. It works for 30 minutes. Nothing arrived? Ask your admin to reset your password.</p>
        <Link href="/login" className="font-medium text-brand-text">
          Back to log in
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Work email" name="email" type="email" autoComplete="email" errors={fieldErrors} required />
      <FormError message={error} />
      <button type="submit" disabled={busy} className="btn-brand mt-1 cursor-pointer rounded-[14px] p-3.5 text-base font-medium disabled:cursor-wait disabled:opacity-70">
        {busy ? "Sending…" : "Send reset link"}
      </button>
      <p className="text-[14px] text-muted">
        <Link href="/login" className="font-medium text-brand-text">
          Back to log in
        </Link>
      </p>
    </form>
  );
}
