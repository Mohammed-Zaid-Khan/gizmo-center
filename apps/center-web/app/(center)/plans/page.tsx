import type { Metadata } from "next";
import { ComingSoon } from "@/components/ComingSoon";

export const metadata: Metadata = { title: "Plans & points" };

export default function Page() {
  return <ComingSoon title="Plans & points" step={2} points={["Create and edit vendor plans", "Point cost per service", "Recharge or adjust a vendor's points, with a reason"]} />;
}
