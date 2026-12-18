"use client";

import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import type { FieldErrors } from "@/lib/client-api";

export function FieldError({ errors, name }: { errors?: FieldErrors; name: string }) {
  const msg = errors?.[name]?.[0];
  if (!msg) return null;
  return (
    <p id={`${name}-error`} className="text-[13px] text-bad">
      {msg}
    </p>
  );
}

type Base = { label: string; name: string; errors?: FieldErrors; hint?: string };

export function TextField({ label, name, errors, hint, ...rest }: Base & InputHTMLAttributes<HTMLInputElement>) {
  const invalid = Boolean(errors?.[name]?.length);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm text-muted">
        {label}
      </label>
      <input
        id={name}
        name={name}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${name}-error` : undefined}
        className={`field ${invalid ? "border-bad" : ""}`}
        {...rest}
      />
      {hint && !invalid && <p className="text-[13px] text-faint">{hint}</p>}
      <FieldError errors={errors} name={name} />
    </div>
  );
}

export function SelectField({ label, name, errors, children, ...rest }: Base & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm text-muted">
        {label}
      </label>
      <select id={name} name={name} className="field" {...rest}>
        {children}
      </select>
      <FieldError errors={errors} name={name} />
    </div>
  );
}

export function TextAreaField({ label, name, errors, ...rest }: Base & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm text-muted">
        {label}
      </label>
      <textarea id={name} name={name} rows={3} className="field resize-y" {...rest} />
      <FieldError errors={errors} name={name} />
    </div>
  );
}

/** A group of checkboxes (e.g. services a vendor covers). Submitted as several values with the same name. */
export function CheckboxGroup({
  label,
  name,
  options,
  defaultValues,
  errors,
}: {
  label: string;
  name: string;
  options: { value: string; label: string; disabled?: boolean }[];
  defaultValues: string[];
  errors?: FieldErrors;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm text-muted">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-center gap-2 rounded-[12px] border border-line bg-white px-3 py-2 text-[14px] has-[:checked]:border-tint-line has-[:checked]:bg-tint has-[:checked]:text-brand-text"
          >
            <input
              type="checkbox"
              name={name}
              value={o.value}
              defaultChecked={defaultValues.includes(o.value)}
              disabled={o.disabled}
              className="h-4 w-4 accent-[#FE4F02]"
            />
            {o.label}
          </label>
        ))}
      </div>
      <FieldError errors={errors} name={name} />
    </fieldset>
  );
}

export function Toggle({ name, label, defaultChecked }: { name: string; label: string; defaultChecked: boolean }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-[15px]">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="peer sr-only" />
      <span className="relative h-6 w-11 rounded-full bg-[#D5D5D8] transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-brand after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5" />
      {label}
    </label>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-[12px] bg-bad-bg px-3.5 py-2.5 text-sm text-bad">
      {message}
    </p>
  );
}

export function FormActions({ busy, onCancel, submitLabel = "Save" }: { busy: boolean; onCancel: () => void; submitLabel?: string }) {
  return (
    <div className="mt-2 flex justify-end gap-2">
      <button type="button" onClick={onCancel} className="cursor-pointer rounded-[14px] border border-line px-5 py-3 font-medium hover:bg-card">
        Cancel
      </button>
      <button type="submit" disabled={busy} className="btn-brand cursor-pointer rounded-[14px] px-5 py-3 font-medium disabled:cursor-wait disabled:opacity-70">
        {busy ? "Saving…" : submitLabel}
      </button>
    </div>
  );
}

/** Reads text, number and checkbox-group values from a submitted form. */
export const formText = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const formInt = (f: FormData, k: string) => {
  const v = formText(f, k);
  return v === "" ? Number.NaN : Number(v);
};
export const formAll = (f: FormData, k: string) => f.getAll(k).map(String);
export const formBool = (f: FormData, k: string) => f.get(k) === "on";
