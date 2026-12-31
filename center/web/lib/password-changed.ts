/**
 * Lets the "Forgot password?" tab know when the new password was saved in another tab
 * (the reset link opens in a new tab). Only a time is stored, nothing personal.
 */
const KEY = "gc.passwordChangedAt";

export function markPasswordChanged() {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    // storage blocked: the other tab just keeps its "Resend email" screen
  }
}

/** Calls onChange once a password was changed after `since` (ms), in this tab or another. Returns a cleanup. */
export function watchPasswordChanged(since: number, onChange: () => void) {
  const check = () => {
    try {
      if (Number(localStorage.getItem(KEY) ?? 0) > since) onChange();
    } catch {
      // ignore
    }
  };
  const onStorage = (e: StorageEvent) => e.key === KEY && check();
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
  };
}
