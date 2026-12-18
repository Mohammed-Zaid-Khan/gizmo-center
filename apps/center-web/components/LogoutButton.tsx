"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon, ICONS } from "./Icon";

export function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    await fetch("/api/auth/staff/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }).catch(() => null);
    router.replace("/login");
    router.refresh();
  }

  return (
    <button
      type="button"
      onClick={logout}
      disabled={busy}
      aria-label="Log out"
      title="Log out"
      className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-[12px] border border-line text-body hover:bg-card disabled:opacity-60"
    >
      <Icon path={ICONS.logout} size={18} />
    </button>
  );
}
