"use client";

import { useState, type FormEvent } from "react";
import { send, type FieldErrors } from "./client-api";

type Schema = { safeParse: (v: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } } };

/**
 * The logged-out forms: every field is mandatory, problems show under the field, and
 * "confirm password" (name="confirm") must match. Calls onDone when the API accepts it.
 */
export function useAuthForm(path: string, schema: Schema, onDone: () => void, extra: Record<string, string> = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const typed = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const errors: FieldErrors = {};
    const parsed = schema.safeParse({ ...typed, ...extra });
    for (const i of parsed.error?.issues ?? []) errors[String(i.path[0])] ??= [i.message];
    for (const [key, value] of Object.entries(typed)) if (!value.trim()) errors[key] = ["This field is required"];
    if ("confirm" in typed && typed.confirm && typed.confirm !== typed.password) errors.confirm = ["The passwords don't match"];
    setFieldErrors(errors);
    setError(null);
    if (Object.keys(errors).length) return;

    setBusy(true);
    const r = await send("POST", path, { ...typed, ...extra });
    setBusy(false);
    if (r.ok) return onDone();
    setFieldErrors(r.fieldErrors);
    setError(r.message);
  }

  return { onSubmit, busy, error, fieldErrors };
}
