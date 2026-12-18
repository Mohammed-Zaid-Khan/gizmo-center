import type { Metadata } from "next";
import { ComingSoon } from "@/components/ComingSoon";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return <ComingSoon title="Settings" step={2} points={["Team members and their roles", "Areas and pincodes we serve", "Lead timer length"]} />;
}
