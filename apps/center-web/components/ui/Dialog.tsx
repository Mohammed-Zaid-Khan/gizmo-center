"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon, ICONS } from "../Icon";

/** Pop-up window built on the browser's <dialog> (handles Esc, focus and the backdrop). */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on the backdrop
      }}
      aria-labelledby="dialog-title"
      className={`m-auto w-[calc(100%-32px)] rounded-[24px] border border-line bg-white p-0 text-ink shadow-[0_24px_60px_rgba(0,0,0,0.18)] backdrop:bg-black/30 ${
        wide ? "max-w-[720px]" : "max-w-[520px]"
      }`}
    >
      {open && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
            <div>
              <h2 id="dialog-title" className="text-[19px] font-medium tracking-[-0.3px]">
                {title}
              </h2>
              {description && <p className="mt-1 text-sm text-muted">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[12px] text-muted hover:bg-card"
            >
              <Icon path={ICONS.close} size={18} />
            </button>
          </div>
          <div className="overflow-y-auto px-6 py-5">{children}</div>
        </div>
      )}
    </dialog>
  );
}
