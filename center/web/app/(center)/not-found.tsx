import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-[560px] py-16 text-center">
      <h1 className="heading-grad text-[40px] leading-[1.1]">Not found.</h1>
      <p className="mt-3 text-[16px] text-muted">This record doesn’t exist or was removed.</p>
      <Link href="/" className="btn-brand mt-6 inline-flex rounded-[14px] px-5 py-3 font-medium no-underline">
        Back to dashboard
      </Link>
    </div>
  );
}
