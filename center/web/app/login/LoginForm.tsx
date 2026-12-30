"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { staffLoginSchema, type DEMO_ACCOUNTS } from "@gizmocare/shared";
import { GoogleButton } from "@/components/GoogleButton";
import { TextField } from "@/components/ui/form";
import type { FieldErrors } from "@/lib/client-api";

/** Only allow going back to a page on this site (blocks ?next=https://evil.com). */
function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

/** What the API reports after "Continue with Google" didn't log someone in. */
const GOOGLE_MESSAGES: Record<string, string> = {
  disabled: "This account is switched off. Ask your GizmoCare admin.",
  failed: "Google sign-in didn't work. Please try again.",
  off: "Google sign-in isn't set up yet. Use your email and password.",
};

type Demo = { accounts: typeof DEMO_ACCOUNTS; password: string };

export function LoginForm({ demo }: { demo?: Demo }) {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);

  /** Demo buttons type the account into the boxes; "Log in" still has to be pressed. */
  function fillDemo(email: string, password: string) {
    const inputs = formRef.current?.elements;
    (inputs?.namedItem("email") as HTMLInputElement).value = email;
    (inputs?.namedItem("password") as HTMLInputElement).value = password;
    setFieldErrors({});
    setError(null);
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const errors: FieldErrors = {};
    if (!email) errors.email = ["Enter your work email"];
    else if (!staffLoginSchema.shape.email.safeParse(email).success) errors.email = ["Enter a valid email"];
    if (!password) errors.password = ["Enter your password"];
    setFieldErrors(errors);
    setError(null);
    if (Object.keys(errors).length === 0) void logIn(email, password);
  }

  async function logIn(email: unknown, password: unknown) {
    setError(null);
    const parsed = staffLoginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError("Enter a valid email and your password.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/staff/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error?.message ?? "Couldn't log in. Please try again.");
        setBusy(false);
        return;
      }
      // a full page load: start clean, with nothing left over from an earlier account
      window.location.assign(safeNext(params.get("next")));
    } catch {
      setError("Can't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <TextField label="Work email" name="email" type="email" autoComplete="username" errors={fieldErrors} required />
      <TextField label="Password" name="password" type="password" autoComplete="current-password" errors={fieldErrors} required />
      <Link href="/forgot-password" className="-mt-2 self-end text-[13px] font-medium text-brand-text">
        Forgot password?
      </Link>
      {!error && GOOGLE_MESSAGES[params.get("google") ?? ""] && (
        <p role="status" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm text-warn">
          {GOOGLE_MESSAGES[params.get("google") ?? ""]}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-bad-bg px-3.5 py-2.5 text-sm text-bad">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="btn-brand mt-1 cursor-pointer rounded-[14px] p-3.5 text-base font-medium disabled:cursor-wait disabled:opacity-70"
      >
        {busy ? "Logging in…" : "Log in to GizmoCare Center →"}
      </button>
      <GoogleButton next={params.get("next")} />
      <p className="text-center text-[14px] text-muted">
        New to the team?{" "}
        <Link href="/signup" className="font-medium text-brand-text">
          Create account
        </Link>
      </p>
      {demo && (
        <fieldset className="border-t border-line pt-3">
          <legend className="pr-2 text-[13px] text-muted">QUICK DEMO ACCOUNT</legend>
          <div className={`mt-1 grid gap-2 ${demo.accounts.length > 1 ? "grid-cols-3" : ""}`}>
            {demo.accounts.map((a) => (
              <button
                key={a.email}
                type="button"
                disabled={busy}
                onClick={() => fillDemo(a.email, demo.password)}
                className="cursor-pointer rounded-xl border border-tint-line bg-tint px-3 py-2.5 text-left text-sm font-medium text-ink focus:border-brand focus:bg-tint hover:border-tint-line hover:bg-tint disabled:cursor-wait disabled:opacity-70"
              >
                {a.label}
                <span className="block text-xs font-normal text-muted">{a.hint}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}
    </form>
  );
}
