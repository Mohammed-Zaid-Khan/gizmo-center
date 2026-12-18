import type { Metadata } from "next";
import { ComingSoon } from "@/components/ComingSoon";

export const metadata: Metadata = { title: "Technicians" };

export default function Page() {
  return <ComingSoon title="Technicians" step={2} points={["GizmoCare's own in-house technicians", "Which services each one can do", "Mark technicians active or off duty"]} />;
}
