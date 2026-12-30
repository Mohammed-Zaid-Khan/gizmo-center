import Link from "next/link";
import { LogoMark } from "./LogoMark";

/** `compact` hides the name (collapsed sidebar). */
export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5 rounded-[10px] no-underline">
      <LogoMark size={36} />
      <span className={`leading-tight ${compact ? "lg:hidden" : ""}`}>
        <span className="block text-[17px] font-semibold tracking-[-0.4px] text-brand-text">GizmoCare</span>
        <span className="block text-[12px] text-faint">Center</span>
      </span>
    </Link>
  );
}
