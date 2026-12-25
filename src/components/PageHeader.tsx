"use client";

import { Children, Fragment, createContext, isValidElement, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { cn } from "./ui";

/** The top bar's slot for the page name, set by AppShell. */
export const TopBarTitle = createContext<HTMLElement | null>(null);
/** The top bar's slot for the page's action buttons, set by AppShell. */
export const TopBarActions = createContext<HTMLElement | null>(null);

/* Header actions are the small size everywhere (h-9), text-xs on a phone. */
const actionBtn =
  "[&_:is(button,a)]:h-9 [&_:is(button,a)]:min-h-9 [&_:is(button,a)]:max-w-[36vw] [&_:is(button,a)]:overflow-hidden [&_:is(button,a)]:text-ellipsis [&_:is(button,a)]:whitespace-nowrap [&_:is(button,a)]:px-2.5 [&_:is(button,a)]:py-0 [&_:is(button,a)]:text-xs [&_svg]:shrink-0 sm:[&_:is(button,a)]:max-w-none sm:[&_:is(button,a)]:px-3 sm:[&_:is(button,a)]:text-sm";

/** Buttons in the app header: all inline on wide screens; on a phone the first two
 *  show and the rest sit behind a "more" menu, so the bar never overflows. */
function HeaderActions({ children, compact }: { children: ReactNode; compact?: boolean }) {
  const slot = useContext(TopBarActions);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const flatten = (nodes: ReactNode): ReactNode[] =>
    Children.toArray(nodes).flatMap((n) =>
      isValidElement(n) && n.type === Fragment ? flatten((n as ReactElement<{ children?: ReactNode }>).props.children) : [n]
    );
  const items = flatten(children).filter(Boolean);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  if (!slot || items.length === 0) return null;
  // Compact content (e.g. POS cart tabs) must stay visible: one scrolling row,
  // never the overflow menu, and rendered once so tab state is not duplicated.
  if (compact) {
    return createPortal(
      <div className="flex max-w-[58vw] items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:max-w-none">
        {children}
      </div>,
      slot
    );
  }
  const overflow = items.slice(2);
  return createPortal(
    <div ref={ref} className="relative flex min-w-0 max-w-full items-center gap-1 sm:gap-1.5">
      <div className={cn("hidden items-center gap-1.5 sm:flex", actionBtn)}>{items}</div>
      <div className={cn("flex min-w-0 items-center gap-1 sm:hidden", actionBtn)}>{items.slice(0, 2)}</div>
      {overflow.length > 0 && (
        <div className="sm:hidden">
          <button
            type="button"
            aria-label="နောက်ထပ် လုပ်ဆောင်ချက်များ"
            aria-expanded={open}
            title="နောက်ထပ် လုပ်ဆောင်ချက်များ"
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-100 dark:border-night-700 dark:bg-night-800 dark:text-zinc-300 dark:hover:bg-night-750 dark:hover:text-zinc-50"
          >
            <MoreHorizontal size={18} />
          </button>
          {open && (
            <div
              className={cn(
                "animate-menu-in absolute right-0 top-full z-40 mt-1.5 flex min-w-44 flex-col items-stretch gap-0.5 rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-night-750 dark:bg-night-850 dark:shadow-black/40",
                "[&_:is(button,a)]:h-9 [&_:is(button,a)]:min-h-9 [&_:is(button,a)]:w-full [&_:is(button,a)]:max-w-none [&_:is(button,a)]:justify-start [&_:is(button,a)]:px-3 [&_:is(button,a)]:text-sm"
              )}
              onClick={() => setOpen(false)}
            >
              {overflow}
            </div>
          )}
        </div>
      )}
    </div>,
    slot
  );
}

/** Put a page's primary buttons into the app header instead of a row of their own.
 *  `compact` keeps always-visible small content (tabs) in one scrolling header row. */
export function PageActions({ children, compact }: { children: ReactNode; compact?: boolean }) {
  return <HeaderActions compact={compact}>{children}</HeaderActions>;
}

/** A page's name in the top bar; its buttons (`children`) go to the header's right side,
 *  and only the search/filters (`lead`) stay as one compact row at the top of the page. */
export function PageHeader({ title, lead, children, className }: { title: ReactNode; lead?: ReactNode; children?: ReactNode; className?: string }) {
  const slot = useContext(TopBarTitle);
  return (
    <>
      {slot && createPortal(<h1 className="page-title truncate text-base font-bold leading-tight text-gray-900 dark:text-zinc-100">{title}</h1>, slot)}
      {children && <HeaderActions>{children}</HeaderActions>}
      {lead && (
        <div className={cn("no-print flex flex-wrap items-center gap-2", className)}>
          <div className="flex min-w-[12rem] flex-1 flex-wrap items-center gap-2 [&_:is(input,select)]:h-9 [&_:is(input,select)]:min-h-9">{lead}</div>
        </div>
      )}
    </>
  );
}
