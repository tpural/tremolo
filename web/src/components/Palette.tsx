import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { rank, type JumpItem } from "../lib/palette";

/** isMac picks the shortcut's name: ⌘K on a Mac, Ctrl K elsewhere. */
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const SHORTCUT = isMac ? "⌘K" : "Ctrl K";

/** usePaletteKey opens the box on Ctrl+K or ⌘K, from anywhere, even a text field. */
export function usePaletteKey(open: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}

/**
 * Palette is a box to jump to any page, dashboard or host by typing part of
 * its name, or to do one of a few things. Arrows move, Enter opens, Escape closes.
 */
export function Palette({ items, onClose, extra }: { items: JumpItem[]; onClose: () => void; extra?: (typed: string) => JumpItem[] }) {
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => [...rank(items, typed), ...(extra?.(typed.trim()) ?? [])], [items, typed, extra]);
  const current = Math.min(at, Math.max(0, shown.length - 1));

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (!d.open) d.showModal?.();
    // Escape and clicks outside close it; the browser restores focus.
    const close = () => onClose();
    d.addEventListener("close", close);
    return () => d.removeEventListener("close", close);
  }, [onClose]);

  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const choose = (item: JumpItem | undefined) => {
    if (!item) return;
    dialog.current?.close();
    if (item.run) item.run();
    else if (item.to) navigate(item.to);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) {
      e.preventDefault();
      setAt((current + 1) % Math.max(1, shown.length));
    } else if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) {
      e.preventDefault();
      setAt((current - 1 + shown.length) % Math.max(1, shown.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(shown[current]);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label="Jump to"
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      className="m-0 mx-auto mt-[12vh] w-[min(40rem,calc(100vw-2rem))] max-w-none overflow-hidden rounded-xl border border-line bg-panel p-0 text-fg shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Search className="size-4 shrink-0 text-muted" />
        <input
          autoFocus
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKey}
          placeholder="Jump to a page, dashboard or host…"
          aria-label="Jump to"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={shown.length ? `palette-${current}` : undefined}
          className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
          style={{ outline: "none" }}
        />
        <kbd className="hidden rounded border border-line px-1.5 py-0.5 text-[10px] text-muted sm:inline">Esc</kbd>
      </div>
      <ul ref={list} id="palette-list" role="listbox" className="max-h-[min(60vh,28rem)] overflow-y-auto p-1.5">
        {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">Nothing matches “{typed}”.</li>}
        {shown.map((item, i) => {
          const heading = i === 0 || item.group !== shown[i - 1].group;
          return (
            <li key={`${item.group}/${item.label}/${item.to ?? ""}`} role="presentation">
              {heading && <p className="px-2.5 pt-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted">{item.group}</p>}
              <div
                id={`palette-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === current}
                onMouseMove={() => i !== current && setAt(i)}
                onClick={() => choose(item)}
                className={`flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm ${i === current ? "bg-panel-2 text-fg" : "text-fg/90"}`}
              >
                <span className="min-w-0 truncate">{item.label}</span>
                {item.hint && <span className="min-w-0 truncate text-xs text-muted">{item.hint}</span>}
                {i === current && <CornerDownLeft className="ml-auto size-3.5 shrink-0 text-muted" />}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="hidden gap-4 border-t border-line px-3 py-2 text-[11px] text-muted sm:flex">
        <span>↑↓ move</span>
        <span>Enter open</span>
        <span>Esc close</span>
        <span className="ml-auto">On the Logs page, / jumps to search</span>
      </p>
    </dialog>
  );
}
