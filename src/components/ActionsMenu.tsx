"use client";

import { useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/components/ui";

export function ActionsMenu({ options, onPick, compact = false, label = "Actions" }: {
  options: { value: string; label: string; hidden?: boolean; disabled?: boolean; danger?: boolean }[];
  onPick: (value: string) => void;
  compact?: boolean;
  label?: string;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const visibleOptions = options.filter((option) => !option.hidden);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const panel = menu.current;
      if (panel && !event.composedPath().includes(panel)) panel.hidePopover();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        aria-label={label}
        popoverTarget={id}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-lg text-gray-600 transition hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-brand-500 dark:text-zinc-300 dark:hover:bg-night-800",
          compact ? "h-8 w-8" : "h-9 w-9 border border-gray-300 bg-white dark:border-night-700 dark:bg-night-800 dark:hover:bg-night-750",
        )}
        onClick={(event) => {
          const panel = menu.current;
          if (!panel || open) return;
          const anchor = event.currentTarget.getBoundingClientRect();
          const width = Math.min(208, window.innerWidth - 16);
          const below = window.innerHeight - anchor.bottom - 12;
          const above = anchor.top - 12;
          const flip = below < visibleOptions.length * 36 + 10 && above > below;
          panel.style.width = `${width}px`;
          panel.style.left = `${Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8))}px`;
          panel.style.top = flip ? "auto" : `${anchor.bottom + 4}px`;
          panel.style.bottom = flip ? `${window.innerHeight - anchor.top + 4}px` : "auto";
          panel.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
        }}
      >
        <MoreHorizontal size={16} aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        onToggle={(event) => setOpen(event.newState === "open")}
        className="animate-menu-in fixed inset-auto m-0 overflow-y-auto overscroll-contain rounded-xl border border-gray-200 bg-white p-1 text-sm text-gray-700 shadow-lg dark:border-night-750 dark:bg-night-850 dark:text-zinc-200"
      >
        {visibleOptions.map(({ value, label, disabled, danger }) => (
          <button
            key={value}
            type="button"
            disabled={disabled}
            className={cn("block min-h-9 w-full rounded-lg px-2.5 py-1.5 text-left leading-snug whitespace-normal hover:bg-gray-100 focus-visible:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-night-800 dark:focus-visible:bg-night-800", danger && "text-red-700 dark:text-red-300")}
            onClick={() => { menu.current?.hidePopover(); onPick(value); }}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}
