"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

export type FieldErrors = Record<string, string[] | undefined>;
export type ApiResult<T> = { ok: true; data: T } | { ok: false; message: string; fieldErrors: FieldErrors; status?: number };

/** Calls the API from the browser (through /api on this site). Always JSON. */
export async function send<T = unknown>(method: "POST" | "PATCH" | "PUT" | "DELETE", path: string, body: unknown = {}): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (res.status === 401) return { ok: false, message: "Your session has ended. Please log in again.", fieldErrors: {}, status: 401 };
    if (!res.ok) {
      return {
        ok: false,
        message: json?.error?.message ?? "Something went wrong. Please try again.",
        fieldErrors: (json?.error?.details as FieldErrors) ?? {},
      };
    }
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, message: "Can't reach the server. Check your connection.", fieldErrors: {} };
  }
}

/**
 * Wraps a save: tracks busy state and errors, and refreshes the page data on success.
 * Usage: const { run, busy, error, fieldErrors } = useAction(); await run(() => send(...))
 */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const run = useCallback(
    async <T,>(fn: () => Promise<ApiResult<T>>): Promise<T | null> => {
      setBusy(true);
      setError(null);
      setFieldErrors({});
      const r = await fn();
      setBusy(false);
      if (!r.ok) {
        if (r.status === 401) router.push("/login");
        setError(r.message);
        setFieldErrors(r.fieldErrors);
        return null;
      }
      router.refresh();
      return r.data;
    },
    [router],
  );

  const reset = useCallback(() => {
    setError(null);
    setFieldErrors({});
  }, []);

  return { run, busy, error, fieldErrors, reset };
}

/** "₹1,999" ↔ paise helpers for form inputs. */
export const rupeesToPaise = (v: string) => Math.round(Number(v) * 100);
export const paiseToRupees = (p: number) => String(p / 100);

/** Dates always in India time, so server and browser show the same thing. */
export const fmtDate = (iso: string | null, withTime = false) =>
  iso
    ? new Intl.DateTimeFormat("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
        timeZone: "Asia/Kolkata",
      }).format(new Date(iso))
    : "—";
