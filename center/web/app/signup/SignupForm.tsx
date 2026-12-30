"use client";

import Link from "next/link";
import { useState } from "react";
import { signupSchema } from "@gizmocare/shared";
import { GoogleButton } from "@/components/GoogleButton";
import { FormError, TextField } from "@/components/ui/form";
import { useAuthForm } from "@/lib/auth-form";

export function SignupForm() {
  const [sent, setSent] = useState(false);
  const { onSubmit, busy, error, fieldErrors } = useAuthForm("/auth/staff/signup", signupSchema, () => setSent(true));

  if (sent) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-tint-line bg-tint p-5">
        <p className="font-medium">Check your email</p>
        <p className="text-[15px] text-body">Open the link we sent to confirm your address. It works for 24 hours. Then you can log in. If you already had an account with this email, use “Forgot password”.</p>
        <Link href="/login" className="font-medium text-brand-text">
          Back to log in
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Full name" name="name" autoComplete="name" errors={fieldErrors} required />
      <TextField label="Work email" name="email" type="email" autoComplete="email" errors={fieldErrors} required />
      <TextField label="Password" name="password" type="password" autoComplete="new-password" errors={fieldErrors} required />
      <TextField label="Password again" name="confirm" type="password" autoComplete="new-password" errors={fieldErrors} required />
      <FormError message={error} />
      <button type="submit" disabled={busy} className="btn-brand mt-1 cursor-pointer rounded-[14px] p-3.5 text-base font-medium disabled:cursor-wait disabled:opacity-70">
        {busy ? "Creating…" : "Create account"}
      </button>
      <GoogleButton />
      <p className="text-[14px] text-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand-text">
          Log in
        </Link>
      </p>
    </form>
  );
}
