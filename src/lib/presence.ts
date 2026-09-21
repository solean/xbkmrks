import { useEffect, useState } from "react";

/**
 * Keeps the last non-null value mounted for `exitMs` after it goes null so the
 * element can play an exit transition. `closing` drives `data-closing` in CSS.
 */
export function usePresence<T>(value: T | null, exitMs: number): { shown: T | null; closing: boolean } {
  const [retained, setRetained] = useState(value);

  useEffect(() => {
    if (value !== null) {
      setRetained(value);
      return;
    }
    const timer = window.setTimeout(() => setRetained(null), exitMs);
    return () => clearTimeout(timer);
  }, [value, exitMs]);

  if (value !== null) return { shown: value, closing: false };
  return { shown: retained, closing: retained !== null };
}
