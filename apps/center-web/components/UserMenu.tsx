import type { StaffRole } from "@gizmocare/shared";
import { getCurrentStaff } from "@/lib/api";
import { LogoutButton } from "./LogoutButton";

const ROLE_LABEL: Record<StaffRole, string> = { ADMIN: "Admin", OPS_MANAGER: "Ops manager", OPS_AGENT: "Ops agent" };

export async function UserMenu() {
  const staff = await getCurrentStaff();
  const initials = staff.name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-tint text-[13px] font-semibold text-brand-text">
        {initials}
      </span>
      <span className="hidden leading-tight sm:block">
        <span className="block text-[14px] font-medium">{staff.name}</span>
        <span className="block text-[12px] text-faint">{ROLE_LABEL[staff.role]}</span>
      </span>
      <LogoutButton />
    </div>
  );
}

export function UserMenuSkeleton() {
  return <div className="h-9 w-40 rounded-full bg-card" aria-hidden="true" />;
}
