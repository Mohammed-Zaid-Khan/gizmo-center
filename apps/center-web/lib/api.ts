import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { StaffMe } from "@gizmocare/shared";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

/**
 * Calls the Express API from the server, passing the staff member's login cookie along.
 * If the session has ended, sends them to the login page.
 * Must be used inside a <Suspense> boundary (it reads cookies).
 */
export async function apiGet<T>(path: string): Promise<T> {
  const cookieHeader = (await cookies()).toString();
  const res = await fetch(`${API_URL}${path}`, {
    headers: { cookie: cookieHeader, accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 401) redirect("/login");
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`API ${path} failed with ${res.status}`);
  return (await res.json()) as T;
}

/** The logged-in staff member. Redirects to /login if not logged in. */
export async function getCurrentStaff(): Promise<StaffMe> {
  const { staff } = await apiGet<{ staff: StaffMe }>("/auth/staff/me");
  return staff;
}

/** Admins and ops managers can edit records; ops agents can only view. */
export function canEdit(role: StaffMe["role"]) {
  return role === "ADMIN" || role === "OPS_MANAGER";
}
