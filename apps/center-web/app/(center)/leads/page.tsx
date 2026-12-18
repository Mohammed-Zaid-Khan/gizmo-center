import type { Metadata } from "next";
import { ComingSoon } from "@/components/ComingSoon";

export const metadata: Metadata = { title: "Leads" };

export default function Page() {
  return <ComingSoon title="Leads" step={3} points={["All repair requests with their countdown timer", "Add a lead from a phone call", "Filter by service, area and status"]} />;
}
