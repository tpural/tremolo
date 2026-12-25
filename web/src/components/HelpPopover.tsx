import { CircleHelp } from "lucide-react";
import { useEffect, useId, useRef } from "react";

/**
 * HelpPopover is a (?) button that shows a panel's explanation in a small box next to it, so the
 * explanation doesn't take a panel's space until someone asks for it. It uses the browser's own
 * popover: a click, Enter or Space opens it, a click outside or Escape closes it, and screen
 * readers hear the button as expanded or not.
 */
export function HelpPopover({ text, label }: { text: string; label: string }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pop = box.current;
    if (!pop) return;
    // Next to the button, inside the window: below it, or above when there's no room below.
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      if (!b) return;
      const width = Math.min(320, window.innerWidth - 16);
      pop.style.width = `${width}px`;
      pop.style.left = `${Math.max(8, Math.min(b.right - width, window.innerWidth - width - 8))}px`;
      const below = b.bottom + 6;
      const tall = pop.offsetHeight;
      pop.style.top = `${below + tall > window.innerHeight - 8 && b.top - 6 - tall > 8 ? b.top - 6 - tall : below}px`;
    };
    // A fixed box would drift from its button as the page scrolls, so scrolling closes it.
    const close = () => pop.hidePopover?.();
    const toggled = (e: Event) => {
      if ((e as ToggleEvent).newState === "open") {
        place();
        window.addEventListener("scroll", close, { capture: true, passive: true, once: true });
        window.addEventListener("resize", close, { once: true });
      } else {
        window.removeEventListener("scroll", close, { capture: true });
        window.removeEventListener("resize", close);
      }
    };
    pop.addEventListener("toggle", toggled);
    return () => {
      pop.removeEventListener("toggle", toggled);
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
    };
  }, []);
  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        data-touch
        className="-my-1 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-panel-2 hover:text-fg"
        aria-label={`About ${label}`}
        title="What this shows"
      >
        <CircleHelp className="size-3.5" />
      </button>
      <div
        ref={box}
        id={id}
        popover="auto"
        role="note"
        className="fixed inset-auto m-0 max-h-[60vh] overflow-auto rounded-lg border border-line bg-panel p-3 text-xs leading-5 text-fg shadow-xl"
      >
        {text}
      </div>
    </>
  );
}
