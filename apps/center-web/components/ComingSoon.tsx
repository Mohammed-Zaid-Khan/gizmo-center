/** Placeholder for pages built in later steps. */
export function ComingSoon({ title, step, points }: { title: string; step: number; points: string[] }) {
  return (
    <div className="mx-auto max-w-[1200px]">
      <h1 className="heading-grad text-[36px] leading-[1.1] md:text-[44px]">{title}</h1>
      <div className="mt-8 rounded-[24px] border border-line bg-white p-8">
        <span className="rounded-full bg-tint px-3 py-1.5 text-[13px] text-brand-text">Coming in step {step}</span>
        <ul className="mt-5 flex flex-col gap-2.5 text-[15px] text-body">
          {points.map((p) => (
            <li key={p} className="flex gap-2.5">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
              {p}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
