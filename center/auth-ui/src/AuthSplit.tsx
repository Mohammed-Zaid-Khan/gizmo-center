import type { ReactNode } from "react";
import { AuthCards, type AuthCard, type AuthStep } from "./AuthCards";

export type AuthSplitProps = {
  /** Orange panel: small badge, headline, text, and the steps shown as cards. */
  badge: string;
  headline: string;
  text: string;
  steps: AuthStep[];
  cards?: AuthCard[];
  /** Heading and one-line help inside the white card (the form may bring its own heading instead). */
  title?: string;
  subtitle?: string;
  children: ReactNode;
  /** Small word next to the logo: "Center", "Partner"… */
  brandSub?: string;
  homeHref?: string;
  /** Optional "back" link above the logo. */
  backLabel?: string;
  /** Small print under the card. */
  footer?: ReactNode;
  /** `wide` for longer forms such as sign-up. */
  size?: "default" | "wide";
  /** Full browser height (login pages). Turn off to place it inside a page that already has a header. */
  fullScreen?: boolean;
};

/** The GizmoCare "three-way bridge": customer, GizmoCare and repairer. */
function Mark({ size }: { size: number }) {
  return (
    <span className="gcauth-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 120 120" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round">
        <path d="M28 82Q37 63 51 56M69 56Q83 63 92 82" />
        <circle cx="60" cy="52" r="9" />
        <circle cx="28" cy="82" r="9" fill="currentColor" stroke="none" />
        <circle cx="92" cy="82" r="9" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}

/**
 * The layout of every logged-out page in all three apps: a rounded white card with the form on one side,
 * the orange panel with animated cards on the other. The CSS is in `auth-split.css` (import it once per app).
 */
export function AuthSplit({
  badge,
  headline,
  text,
  steps,
  cards,
  title,
  subtitle,
  children,
  brandSub,
  homeHref = "/",
  backLabel,
  footer,
  size = "default",
  fullScreen = true,
}: AuthSplitProps) {
  return (
    <div className={`gcauth ${fullScreen ? "is-full" : "is-inline"}`}>
      <aside className="gcauth-panel" aria-label="What GizmoCare does">
        <span aria-hidden="true" className="gcauth-orb gcauth-orb-1" />
        <span aria-hidden="true" className="gcauth-orb gcauth-orb-2" />
        <AuthCards badge={badge} headline={headline} text={text} steps={steps} cards={cards} />
      </aside>

      <main className="gcauth-side">
        {backLabel && (
          <a href={homeHref} className="gcauth-back">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5M11 6l-6 6 6 6" />
            </svg>
            {backLabel}
          </a>
        )}
        <section className={`gcauth-card ${size === "wide" ? "is-wide" : ""}`}>
          <a href={homeHref} className="gcauth-brand gcauth-card-brand" aria-label="GizmoCare home">
            <Mark size={46} />
            <span className="gcauth-brand-text">
              GizmoCare
              {brandSub && <small>{brandSub}</small>}
            </span>
          </a>
          {title && <h1 className="gcauth-title">{title}</h1>}
          {subtitle && <p className="gcauth-sub">{subtitle}</p>}
          {children}
        </section>
        {footer && <div className="gcauth-footer">{footer}</div>}
      </main>

    </div>
  );
}
