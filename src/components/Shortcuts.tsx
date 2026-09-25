import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { IconButton } from "./primitives.tsx";

const KEYS: [string, string][] = [
  ["/  or  ⌘K", "Focus search"],
  ["j  /  k", "Next / previous bookmark"],
  ["↑ ↓ ← →", "Move around the grid"],
  ["Enter", "Open the reader"],
  ["Esc", "Close the reader or leave the search field"],
  ["v", "Switch gallery and list"],
  ["i", "Toggle insights"],
  ["r", "Reshuffle"],
  ["?", "This list"],
];

export function Shortcuts({ closing, onClose }: { closing: boolean; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const restore = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => restore?.focus?.();
  }, []);

  useEffect(() => {
    if (closing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closing, onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-6" data-closing={closing || undefined}>
      <button
        type="button"
        aria-label="Close shortcuts"
        tabIndex={-1}
        onClick={onClose}
        className="overlay-backdrop absolute inset-0 cursor-default bg-black/55 backdrop-blur-[2px]"
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        tabIndex={-1}
        className="overlay-panel relative w-full max-w-sm rounded-2xl bg-raised p-1.5 shadow-[var(--shadow-raised)]"
      >
        <div className="flex items-center justify-between px-2.5 py-1.5">
          <h2 id="shortcuts-title" className="text-title font-semibold text-ink">
            Keyboard
          </h2>
          <IconButton label="Close shortcuts" onClick={onClose}>
            <X className="size-4" strokeWidth={1.75} />
          </IconButton>
        </div>
        <dl className="px-1 pb-1">
          {KEYS.map(([key, description]) => (
            <div key={key} className="flex items-center gap-4 rounded-lg px-1.5 py-1.5">
              <dt className="w-28 shrink-0">
                <kbd className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-sans text-caption text-ink-muted">
                  {key}
                </kbd>
              </dt>
              <dd className="text-label text-ink-muted">{description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
