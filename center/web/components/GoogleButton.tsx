/** A plain link: Google sign-in is a full page visit, handled by the API. */
export function GoogleButton({ next }: { next?: string | null }) {
  return (
    <>
      <div className="flex items-center gap-3 text-[13px] text-faint">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>
      <a
        href={`/api/auth/staff/google${next ? `?next=${encodeURIComponent(next)}` : ""}`}
        className="flex items-center justify-center gap-3 rounded-[14px] border border-line bg-white p-3.5 text-base font-medium text-ink no-underline hover:bg-card"
      >
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
          <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.2-.4-4.7H24v9h12.4c-.5 2.9-2.1 5.300-4.600 6.900v5.800h7.400c4.400-4 6.900-10 6.900-17z" />
          <path fill="#34A853" d="M24 47c6.200 0 11.400-2.1 15.200-5.500l-7.400-5.800c-2.100 1.4-4.700 2.200-7.800 2.200-6 0-11-4-12.800-9.500H3.600v6C7.4 41.800 15.100 47 24 47z" />
          <path fill="#FBBC05" d="M11.2 28.4a13.8 13.8 0 0 1 0-8.8v-6H3.600a23 23 0 0 0 0 20.800z" />
          <path fill="#EA4335" d="M24 10.1c3.400 0 6.400 1.2 8.800 3.400l6.600-6.600C35.4 3.200 30.200 1 24 1 15.100 1 7.400 6.200 3.6 13.600l7.600 6C13 14.100 18 10.1 24 10.1z" />
        </svg>
        Continue with Google
      </a>
    </>
  );
}
