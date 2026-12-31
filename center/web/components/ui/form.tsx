"use client";

import { useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { isEmail, PASSWORD_RULES } from "@gizmocare/shared";
import type { FieldErrors } from "@/lib/client-api";
import { Icon, ICONS } from "../Icon";

/** Marks a mandatory field. Screen readers already hear "required" from the input itself. */
const Mark = ({ show }: { show?: boolean }) =>
  show ? (
    <span aria-hidden="true" className="ml-0.5 text-bad">
      *
    </span>
  ) : null;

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

export function TextField({ label, name, errors, hint, onChange, onBlur, ...rest }: Base & InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false);
  const [value, setValue] = useState(String(rest.defaultValue ?? ""));
  const [left, setLeft] = useState(false);
  const secret = rest.type === "password";
  const choosing = secret && rest.autoComplete === "new-password";
  const newSecret = choosing && name !== "confirm";
  // "confirm password" only checks anything if it is typed: no copying out of either box, no pasting into the second
  const block = (e: { preventDefault: () => void }) => e.preventDefault();
  const guard = choosing ? { onCopy: block, onCut: block, onDragStart: block, ...(name === "confirm" && { onPaste: block, onDrop: block }) } : {};
  // email: judged once the person leaves the box, then kept up to date while they correct it
  const email = rest.type === "email" && left && value.trim() ? (isEmail(value) ? "good" : "bad") : null;
  const problem = email === "bad" ? "Enter a valid email, like name@company.com" : email === "good" ? undefined : errors?.[name]?.[0];
  const invalid = Boolean(problem);
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm text-muted">
        {label}
        <Mark show={rest.required} />
      </label>
      <div className="relative">
        <input
          id={name}
          name={name}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${name}-error` : undefined}
          className={`field ${invalid ? "border-bad" : ""} ${secret ? "pr-12" : ""}`}
          {...rest}
          {...guard}
          onChange={(e) => {
            setValue(e.target.value);
            onChange?.(e);
          }}
          onBlur={(e) => {
            setLeft(true);
            onBlur?.(e);
          }}
          type={secret && shown ? "text" : rest.type}
        />
        {secret && (
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            aria-pressed={shown}
            className="absolute inset-y-0 right-0 flex w-12 cursor-pointer items-center justify-center rounded-[14px] text-muted hover:text-ink"
          >
            <Icon path={shown ? ICONS.eyeOff : ICONS.eye} size={19} />
          </button>
        )}
      </div>
      {hint && !invalid && <p className="text-[13px] text-faint">{hint}</p>}
      {newSecret && (
        <ul aria-label="Password must have" className="flex flex-col gap-0.5 text-[13px]">
          {PASSWORD_RULES.map((r) => (
            <li key={r.label} className={`flex items-center gap-1.5 ${r.ok(value) ? "text-ok" : "text-faint"}`}>
              <span aria-hidden="true" className="w-3 text-center">{r.ok(value) ? "✓" : "•"}</span>
              {r.label}
              <span className="sr-only">{r.ok(value) ? ": done" : ": missing"}</span>
            </li>
          ))}
        </ul>
      )}
      {email === "good" && <p className="text-[13px] text-ok">✓ Email format looks right</p>}
      {problem && (
        <p id={`${name}-error`} className="text-[13px] text-bad">
          {problem}
        </p>
      )}
    </div>
  );
}

export function SelectField({ label, name, errors, children, ...rest }: Base & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm text-muted">
        {label}
        <Mark show={rest.required} />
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
        <Mark show={rest.required} />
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
  required,
}: {
  label: string;
  name: string;
  options: { value: string; label: string; disabled?: boolean }[];
  defaultValues: string[];
  errors?: FieldErrors;
  required?: boolean;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm text-muted">
        {label}
        <Mark show={required} />
      </legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-[14px] has-[:checked]:border-tint-line has-[:checked]:bg-tint has-[:checked]:text-brand-text"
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
    <p role="alert" className="rounded-xl bg-bad-bg px-3.5 py-2.5 text-sm text-bad">
      {message}
    </p>
  );
}

export function FormActions({ busy, onCancel, submitLabel = "Save", cancelLabel = "Cancel" }: { busy: boolean; onCancel: () => void; submitLabel?: string; cancelLabel?: string }) {
  return (
    <div className="sticky -bottom-5 z-10 -mx-6 -mb-5 mt-auto flex justify-end gap-2 border-t border-line bg-white px-6 py-4">
      <button type="button" onClick={onCancel} className="cursor-pointer rounded-[14px] border border-line px-5 py-3 font-medium hover:bg-card">
        {cancelLabel}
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
