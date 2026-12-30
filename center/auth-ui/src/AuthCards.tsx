"use client";

import { useEffect, useState } from "react";

export type AuthCard = { name: string; text: string; icon: string };
export type AuthStep = { name: string; text: string };

/** The four repair services (icon = one SVG path). Same wording as the website. */
export const DEFAULT_CARDS: AuthCard[] = [
  { name: "Mobile phones", text: "Cracked screens, battery, charging port, speaker and software.", icon: "M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" },
  { name: "Laptops & computers", text: "Slow systems, screens, keyboards, upgrades and data.", icon: "M5 5h14v11H5zM2 19h20" },
  { name: "Air conditioners", text: "Not cooling, gas refill, servicing, leaks and installation.", icon: "M3 5h18v8H3zM6 10h12M8 16v1.5M12 16v3M16 16v1.5" },
  { name: "Refrigerators", text: "Not cooling, noise, ice build-up, compressor and door seal.", icon: "M6 3h12v18H6zM6 10h12M9 6v2M9 13v3" },
];

/** The orange panel: service cards and step cards that light up one after the other until someone picks a step. */
export function AuthCards({ badge, headline, text, cards = DEFAULT_CARDS, steps }: { badge: string; headline: string; text: string; cards?: AuthCard[]; steps: AuthStep[] }) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState(false);

  useEffect(() => {
    if (picked || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setStep((s) => (s + 1) % steps.length), 2000);
    return () => clearInterval(t);
  }, [picked, steps.length]);

  return (
    <div className="gcauth-panel-in">
      <div className="gcauth-intro">
        <span className="gcauth-badge">
          <span aria-hidden="true" className="gcauth-dot" />
          {badge}
        </span>
        <h2>{headline}</h2>
        <p>{text}</p>
      </div>

      <ul className="gcauth-cards">
        {cards.map((c, i) => (
          <li key={c.name} className={`gcauth-tile ${i === step % cards.length ? "is-active" : ""}`}>
            <span className="gcauth-tile-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={c.icon} />
              </svg>
            </span>
            <span className="gcauth-tile-body">
              <span className="gcauth-tile-name">{c.name}</span>
              <span className="gcauth-tile-text">{c.text}</span>
            </span>
          </li>
        ))}
      </ul>

      <ol className="gcauth-steps">
        {steps.map((s, i) => (
          <li key={s.name}>
            <button
              type="button"
              aria-pressed={i === step}
              onClick={() => {
                setStep(i);
                setPicked(true);
              }}
              className={`gcauth-step ${i === step ? "is-active" : ""}${picked ? " is-still" : ""}`}
            >
              <span className="gcauth-step-name">
                {i + 1}. {s.name}
              </span>
              <span className="gcauth-step-text">{s.text}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
