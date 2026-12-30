"use client";

import { btnPrimary } from "@/components/ui/bits";

/** Shown inside the Center layout when a page can't load, usually because the server or database can't be reached for a moment. */
export default function CenterError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto mt-16 max-w-[520px] rounded-[24px] border border-line bg-white p-8 text-center">
      <h1 className="mb-2 text-[22px] font-medium">This page couldn&rsquo;t load</h1>
      <p className="mb-6 text-[15px] leading-relaxed text-body">The server or the database didn&rsquo;t answer in time. This usually clears up in a few seconds.</p>
      <button type="button" className={btnPrimary} onClick={() => retry()}>
        Try again
      </button>
    </div>
  );
}
