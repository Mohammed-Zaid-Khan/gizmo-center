"use client";

import Link from "next/link";
import { signupSchema } from "@gizmocare/shared";
import { GoogleButton } from "@/components/GoogleButton";
import { FormError, TextField } from "@/components/ui/form";
import { useAuthForm } from "@/lib/auth-form";

export function SignupForm() {
  // the account is ready at once: open the dashboard (a full load, so nothing from an earlier login lingers)
  const { onSubmit, busy, error, fieldErrors } = useAuthForm("/auth/staff/signup", signupSchema, () => window.location.assign("/"));

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Full name" name="name" autoComplete="name" errors={fieldErrors} required />
      <TextField label="Work email" name="email" type="email" autoComplete="email" errors={fieldErrors} required />
      <TextField label="Password" name="password" type="password" autoComplete="new-password" errors={fieldErrors} required />
      <TextField label="Confirm password" name="confirm" type="password" autoComplete="new-password" errors={fieldErrors} required />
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
