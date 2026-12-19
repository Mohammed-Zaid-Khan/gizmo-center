"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { staffLoginSchema, type DEMO_ACCOUNTS } from "@gizmocare/shared";

/** Only allow going back to a page on this site (blocks ?next=https://evil.com). */
function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

type Demo = { accounts: typeof DEMO_ACCOUNTS; password: string };

export function LoginForm({ demo }: { demo?: Demo }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void logIn(form.get("email"), form.get("password"));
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
      router.replace(safeNext(params.get("next")));
      router.refresh();
    } catch {
      setError("Can't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-sm text-muted">
          Work email
        </label>
        <input id="email" name="email" type="email" autoComplete="username" required className="field" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-sm text-muted">
          Password
        </label>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="field" />
      </div>
      {error && (
        <p role="alert" className="rounded-[12px] bg-bad-bg px-3.5 py-2.5 text-sm text-bad">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="btn-brand mt-1 cursor-pointer rounded-[14px] p-3.5 text-base font-medium disabled:cursor-wait disabled:opacity-70"
      >
        {busy ? "Logging in…" : "Log in →"}
      </button>
      <p className="text-[13px] text-muted">Forgot your password? Ask your GizmoCare admin to reset it.</p>
      {demo && (
        <fieldset className="mt-2 border-t border-line pt-4">
          <legend className="pr-2 text-[13px] text-muted">Use a demo account</legend>
          <div className="mt-1 grid grid-cols-3 gap-2">
            {demo.accounts.map((a) => (
              <button
                key={a.email}
                type="button"
                disabled={busy}
                onClick={() => void logIn(a.email, demo.password)}
                className="cursor-pointer rounded-[12px] border border-line bg-card px-2 py-2.5 text-sm font-medium text-ink hover:border-tint-line hover:bg-tint disabled:cursor-wait disabled:opacity-70"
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
