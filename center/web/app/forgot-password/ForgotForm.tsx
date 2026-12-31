"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { forgotPasswordSchema } from "@gizmocare/shared";
import { FormError, TextField } from "@/components/ui/form";
import { useAuthForm } from "@/lib/auth-form";
import { send } from "@/lib/client-api";
import { watchPasswordChanged } from "@/lib/password-changed";

/** Seconds to wait before the reset email can be sent again. */
const RESEND_WAIT = 60;

export function ForgotForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const [resending, setResending] = useState(false);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [changed, setChanged] = useState(false);
  const { onSubmit, busy, error, fieldErrors } = useAuthForm("/auth/staff/forgot-password", forgotPasswordSchema, () => {
    setSent(true);
    setSentAt(Date.now());
    setWait(RESEND_WAIT);
  });

  // the reset link opens in another tab: once the new password is saved there, stop offering "Resend"
  useEffect(() => (sent && !changed ? watchPasswordChanged(sentAt, () => setChanged(true)) : undefined), [sent, changed, sentAt]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  function submit(e: FormEvent<HTMLFormElement>) {
    setEmail(String(new FormData(e.currentTarget).get("email") ?? "").trim());
    return onSubmit(e);
  }

  async function resend() {
    setResending(true);
    setResendNote(null);
    setResendError(null);
    const r = await send("POST", "/auth/staff/forgot-password", { email });
    setResending(false);
    if (!r.ok) return setResendError(r.message);
    setResendNote("A new reset link is on its way. Use the newest email: it works for 30 minutes.");
    setWait(RESEND_WAIT);
  }

  if (sent && changed) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-tint-line bg-tint p-5">
        <p className="font-medium">Password changed</p>
        <p className="text-[15px] text-body">Your new password is saved. You can log in with it now.</p>
        <Link href="/login" replace className="btn-brand rounded-[14px] p-3 text-center text-[15px] font-medium no-underline">
          Log in
        </Link>
      </div>
    );
  }

  if (sent) {
    return (
      <div role="status" className="flex flex-col gap-3 rounded-[18px] border border-tint-line bg-tint p-5">
        <p className="font-medium">Check your email</p>
        <p className="text-[15px] text-body">
          If <span className="font-medium text-ink">{email}</span> has a GizmoCare Center account, a reset link is on its way. It works for 30 minutes. Nothing arrived? Check your spam folder, or send it again.
        </p>
        {resendNote && <p className="text-[14px] text-body">{resendNote}</p>}
        <FormError message={resendError} />
        <button
          type="button"
          onClick={resend}
          disabled={wait > 0 || resending}
          className="btn-brand cursor-pointer rounded-[14px] p-3 text-[15px] font-medium disabled:cursor-not-allowed disabled:opacity-60"
        >
          {resending ? "Sending…" : wait > 0 ? `Resend email in ${wait}s` : "Resend email"}
        </button>
        <div className="flex items-center justify-between text-[14px]">
          <button type="button" onClick={() => { setSent(false); setResendNote(null); setResendError(null); }} className="cursor-pointer font-medium text-brand-text">
            Use a different email
          </button>
          <Link href="/login" className="font-medium text-brand-text">
            Back to log in
          </Link>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <TextField label="Work email" name="email" type="email" autoComplete="email" defaultValue={email} errors={fieldErrors} required />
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
