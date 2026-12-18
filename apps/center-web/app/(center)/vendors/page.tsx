import type { Metadata } from "next";
import { ComingSoon } from "@/components/ComingSoon";

export const metadata: Metadata = { title: "Vendors" };

export default function Page() {
  return <ComingSoon title="Vendors" step={2} points={["Vendor list and profile pages", "Services and areas each vendor covers", "Their technicians, plan and points history"]} />;
}
