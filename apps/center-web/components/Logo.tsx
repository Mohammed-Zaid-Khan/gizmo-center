import Link from "next/link";
import { Icon, ICONS } from "./Icon";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2.5 no-underline">
      <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[linear-gradient(#FF7A3D,#FE4F02)] text-white">
        <Icon path={ICONS.wrench} size={17} strokeWidth={2.2} />
      </span>
      <span className="leading-tight">
        <span className="block text-[17px] font-semibold tracking-[-0.4px] text-ink">GizmoCare</span>
        <span className="block text-[12px] text-faint">Center</span>
      </span>
    </Link>
  );
}
