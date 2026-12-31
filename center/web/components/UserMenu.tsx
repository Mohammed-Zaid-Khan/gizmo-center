import { getCurrentStaff } from "@/lib/api";
import { LogoutButton } from "./LogoutButton";

/** Name and sign-out in the top bar. Center is for admins only, so everyone here is an Admin. */
export async function UserMenu() {
  const staff = await getCurrentStaff();
  return (
    <div className="flex items-center gap-4">
      <span className="hidden text-right leading-tight sm:block">
        <span className="block text-[14px] font-medium">{staff.name}</span>
        <span className="block text-[12px] text-faint">Admin</span>
      </span>
      <LogoutButton />
    </div>
  );
}

export function UserMenuSkeleton() {
  return <div className="h-9 w-40 rounded-full bg-card" aria-hidden="true" />;
}
