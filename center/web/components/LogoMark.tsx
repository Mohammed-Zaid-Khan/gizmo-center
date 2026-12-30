/** The GizmoCare "three-way bridge": customer, GizmoCare and repairer. Same drawing as app/icon.svg. */
export function LogoMark({ size = 40 }: { size?: number }) {
  return (
    <span
      role="img"
      aria-label="GizmoCare Center"
      className="flex shrink-0 rounded-[25%] bg-[linear-gradient(#FF7A3D,#FE4F02)] text-white"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" aria-hidden="true">
        <path d="M28 82Q37 63 51 56M69 56Q83 63 92 82" />
        <circle cx="60" cy="52" r="9" />
        <circle cx="28" cy="82" r="9" fill="currentColor" stroke="none" />
        <circle cx="92" cy="82" r="9" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}
