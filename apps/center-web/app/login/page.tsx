import type { Metadata } from "next";
import { Suspense } from "react";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@gizmocare/shared";
import { Icon, ICONS } from "@/components/Icon";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  // Decided on the server, so a production build never offers demo logins.
  const demo = process.env.NODE_ENV === "production" ? undefined : { accounts: DEMO_ACCOUNTS, password: DEMO_PASSWORD };

  return (
    <main className="grid min-h-screen grid-cols-1 lg:grid-cols-2">
      <section className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-[400px]">
          <div className="mb-10 flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-[linear-gradient(#FF7A3D,#FE4F02)] text-white">
              <Icon path={ICONS.wrench} size={19} strokeWidth={2.2} />
            </span>
            <span className="text-xl font-semibold tracking-[-0.5px]">
              GizmoCare <span className="font-normal text-faint">Center</span>
            </span>
          </div>
          <h1 className="heading-grad mb-2 text-[40px] leading-[1.08]">Welcome back.</h1>
          <p className="mb-8 text-[16px] text-muted">Log in with your GizmoCare team account.</p>
          {/* LoginForm reads ?next= from the URL, so it renders at request time */}
          <Suspense fallback={<div className="h-[260px] rounded-[20px] bg-card" />}>
            <LoginForm demo={demo} />
          </Suspense>
        </div>
      </section>

      <section className="hidden p-6 lg:block">
        <div className="panel-orange flex h-full flex-col justify-end rounded-[28px] p-12 text-white">
          <p className="max-w-[460px] text-[40px] font-light leading-[1.1] tracking-[-1.2px]">
            Every repair request, matched to the right technician.
          </p>
          <p className="mt-4 max-w-[420px] text-[17px] leading-relaxed text-white/90">
            Review new leads, transfer them to verified vendors or take them in-house, before the timer runs out.
          </p>
        </div>
      </section>
    </main>
  );
}
