"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon, ICONS } from "../Icon";

/**
 * Window built on the browser's <dialog> (handles Esc, focus and the backdrop).
 * By default it pops up in the middle (for yes/no questions). With `drawer` it slides in from the right (for forms).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  wide,
  drawer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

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
      aria-labelledby={titleId}
      className={
        drawer
          ? "drawer-panel my-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-140 rounded-l-3xl border-l border-line bg-white p-0 text-ink shadow-[-24px_0_60px_rgba(0,0,0,0.16)] backdrop:bg-black/30"
          : `m-auto w-[calc(100%-32px)] rounded-[24px] border border-line bg-white p-0 text-ink shadow-[0_24px_60px_rgba(0,0,0,0.18)] backdrop:bg-black/30 ${wide ? "max-w-[720px]" : "max-w-[520px]"}`
      }
    >
      {open && (
        <div className={drawer ? "flex h-dvh flex-col" : "flex max-h-[85vh] flex-col"}>
          <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
            <div>
              <h2 id={titleId} className="text-[19px] font-medium tracking-[-0.3px]">
                {title}
              </h2>
              {description && <p className="mt-1 text-sm text-muted">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted hover:bg-card"
            >
              <Icon path={ICONS.close} size={18} />
            </button>
          </div>
          <div className={`overflow-y-auto px-6 py-5 ${drawer ? "flex-1 [&>form]:min-h-full" : ""}`}>{children}</div>
        </div>
      )}
    </dialog>
  );
}
