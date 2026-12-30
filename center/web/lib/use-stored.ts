"use client";

import { useCallback, useSyncExternalStore } from "react";

const EVENT = "gc-stored";
function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** A small choice remembered in this browser (e.g. sidebar collapsed). Empty while rendering on the server. */
export function useStored(key: string) {
  const value = useSyncExternalStore(subscribe, () => window.localStorage.getItem(key) ?? "", () => "");
  const set = useCallback(
    (v: string) => {
      window.localStorage.setItem(key, v);
      window.dispatchEvent(new Event(EVENT));
    },
    [key],
  );
  return [value, set] as const;
}
