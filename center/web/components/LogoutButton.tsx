"use client";

import { useState } from "react";
import { Icon, ICONS } from "./Icon";
import { Dialog } from "./ui/Dialog";

export function LogoutButton() {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);

  async function logout() {
    setBusy(true);
    await fetch("/api/auth/staff/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => null);
    // a full page load, so nothing from this account stays in the browser's memory for the next person
    window.location.replace("/login");
  }

  return (
    <>
    <button
      type="button"
      onClick={() => setAsking(true)}
      aria-haspopup="dialog"
      className="flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-line px-3.5 text-[14px] font-medium text-body hover:bg-card disabled:opacity-60"
    >
      <Icon path={ICONS.logout} size={17} />
      Sign out
    </button>
    <Dialog open={asking} onClose={() => setAsking(false)} title="Sign out?" description="Are you sure you want to sign out?">
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setAsking(false)} className="cursor-pointer rounded-[14px] border border-line px-5 py-3 font-medium hover:bg-card">
          Cancel
        </button>
        <button type="button" onClick={logout} disabled={busy} className="btn-brand cursor-pointer rounded-[14px] px-5 py-3 font-medium disabled:cursor-wait disabled:opacity-70">
          {busy ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </Dialog>
    </>
  );
}
