import { customerEn } from "./customer-en";
import { customerHi } from "./customer-hi";
import { customerKn } from "./customer-kn";
import { en } from "./en";

/**
 * Tiny translation helper shared by the vendor web and mobile apps (no library needed).
 * To add Hindi: copy en.ts to hi.ts, translate the values (keep the keys and {placeholders}),
 * add it to MESSAGES below and "hi" to APP_LANGUAGES in @gizmocare/shared, then run the i18n test.
 */

/** Same keys as English, any text. */
type Shape<T> = { readonly [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };
export type Messages = Shape<typeof en>;

export const MESSAGES = { en } satisfies Record<string, Messages>;
export type Locale = keyof typeof MESSAGES;

/** "login.codeSentTo" style keys, checked by TypeScript. */
type Paths<T, P extends string = ""> = { [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`> }[keyof T & string];
export type MessageKey = Paths<typeof en>;

function lookup(m: unknown, key: string): string | undefined {
  const v = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), m);
  return typeof v === "string" ? v : undefined;
}

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Returns t() for a language. Missing text falls back to English, then to the key itself (never crashes a screen). */
export function createT(locale: string | null | undefined): T {
  const messages = MESSAGES[(locale ?? "en") as Locale] ?? MESSAGES.en;
  return (key, vars) => {
    const text = lookup(messages, key) ?? lookup(MESSAGES.en, key) ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`)) : text;
  };
}

/** Also exported for a translation file's checks: every key and placeholder in English must exist in it. */
export function missingKeys(other: unknown, base: unknown = en, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(base as Record<string, unknown>)) {
    const path = prefix + k;
    const o = (other as Record<string, unknown> | undefined)?.[k];
    if (typeof v === "string") {
      if (typeof o !== "string") out.push(path);
      else for (const ph of v.match(/\{\w+\}/g) ?? []) if (!o.includes(ph)) out.push(`${path} (missing ${ph})`);
    } else out.push(...missingKeys(o, v, `${path}.`));
  }
  return out;
}

/**
 * Title and text of a vendor alert, from its kind and values (used by the apps' Alerts list AND the
 * server's push/SMS, so they always say the same thing). `document` holds a document kind code.
 */
export function alertText(t: T, kind: string, data: Record<string, string | number | null>) {
  const vars: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(data)) if (v !== null && v !== undefined) vars[k] = v;
  if (typeof data.document === "string") vars.document = t(`docs.${data.document}` as MessageKey).toLowerCase();
  return { title: t(`alerts.${kind}.title` as MessageKey, vars), body: t(`alerts.${kind}.body` as MessageKey, vars) };
}


/* ---------- customer website text (separate list: customers and vendors see different words) ---------- */


export type CustomerMessages = Shape<typeof customerEn>;
export const CUSTOMER_MESSAGES = { en: customerEn, hi: customerHi, kn: customerKn } satisfies Record<string, CustomerMessages>;
export type CustomerKey = Paths<typeof customerEn>;
export type CT = (key: CustomerKey, vars?: Record<string, string | number>) => string;

/** t() for the customer website. Same fallbacks as createT. */
export function createCustomerT(locale: string | null | undefined): CT {
  const messages = CUSTOMER_MESSAGES[(locale ?? "en") as keyof typeof CUSTOMER_MESSAGES] ?? CUSTOMER_MESSAGES.en;
  return (key, vars) => {
    const text = lookup(messages, key) ?? lookup(CUSTOMER_MESSAGES.en, key) ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`)) : text;
  };
}
