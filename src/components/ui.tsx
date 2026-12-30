"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, ReactNode, useMemo } from "react";
import { Check, ChevronDown, Download, X, type LucideIcon } from "lucide-react";
import { STATUS_COLORS, fmtMoney } from "@/lib/format";
import { playError, playSuccess } from "@/lib/sound";

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/** A financial amount on one neat line: thousand separators, tabular digits,
 *  the currency small and muted on the same line (never wrapped underneath).
 *  `sign` forces a + / − prefix (income / expense); without it the value's own
 *  sign shows. `tone="auto"` colours negative red and positive green; the
 *  default inherits, for amounts whose colour the caller already sets. */
export function Money({ value, currency, sign, tone, className }: {
  value: string | number | bigint | null | undefined;
  currency?: string;
  sign?: "+" | "-";
  tone?: "auto" | "inherit";
  className?: string;
}) {
  let minor: bigint | null = null;
  try { minor = value === null || value === undefined ? null : BigInt(value); } catch { minor = null; }
  if (minor === null) return <span className={cn("money", className)}>-</span>;
  const negative = sign ? sign === "-" && minor !== 0n : minor < 0n;
  const prefix = sign ? (minor === 0n ? "" : sign) : "";
  const shown = sign && minor < 0n ? -minor : minor;
  return (
    <span className={cn(
      "money",
      tone === "auto" && (negative ? "text-red-600 dark:text-red-400" : minor > 0n ? "text-brand-600 dark:text-brand-300" : ""),
      className,
    )}>
      {prefix}{fmtMoney(shown)}
      {currency && <>{" "}<span className="money-cur">{currency}</span></>}
    </span>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-xl border border-gray-200/80 bg-white p-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:bg-night-850 dark:shadow-none sm:p-4", className)}>
      {children}
    </div>
  );
}

export function StatCard({ label, value, sub, onClick, tone }: {
  label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void;
  tone?: "green" | "red" | "blue" | "amber" | "default";
}) {
  const tones: Record<string, string> = {
    green: "text-emerald-800 dark:text-emerald-300",
    red: "text-red-700 dark:text-red-300",
    blue: "text-sky-800 dark:text-sky-300",
    amber: "text-amber-800 dark:text-amber-300",
    default: "text-navy-900 dark:text-zinc-100",
  };
  const wash: Record<string, string> = {
    green: "bg-emerald-50/80 dark:bg-emerald-500/10",
    red: "bg-red-50/80 dark:bg-red-500/10",
    blue: "bg-sky-50/80 dark:bg-sky-500/10",
    amber: "bg-amber-50/80 dark:bg-amber-500/10",
    default: "bg-white dark:bg-night-850",
  };
  const bars: Record<string, string> = {
    green: "bg-emerald-600", red: "bg-red-600", blue: "bg-sky-600", amber: "bg-amber-500",
    default: "bg-navy-800 dark:bg-brand-500",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative flex h-full w-full flex-col overflow-hidden rounded-xl border border-gray-200/80 p-3 pl-3.5 text-left shadow-[0_1px_2px_rgba(16,24,40,0.04)] dark:border-night-750 dark:shadow-none sm:p-3.5",
        onClick ? "hover:border-gray-300 dark:hover:border-night-700" : "cursor-default active:scale-100",
        wash[tone ?? "default"],
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", bars[tone ?? "default"])} />
      <div className="text-[11px] font-semibold leading-snug text-gray-500 dark:text-zinc-400">{label}</div>
      <div className={cn("mt-1 whitespace-nowrap text-lg font-bold tabular-nums leading-tight [overflow-wrap:normal] sm:text-xl", tones[tone ?? "default"])}>{value}</div>
      <div className="mt-auto min-h-8 pt-1 text-xs leading-snug text-gray-500 dark:text-zinc-400">{sub}</div>
    </button>
  );
}

const TITLE_TONES = {
  blue: "bg-brand-50 text-brand-600 dark:bg-brand-500/15 dark:text-brand-300",
  green: "bg-green-100 text-green-700 dark:bg-green-500/15 dark:text-green-300",
  red: "bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300",
};

/** The head of a card: its icon, title and a line on what it is for; children sit on the right. */
export function CardTitle({ icon: Icon, title, hint, tone = "blue", className, children }: {
  icon: LucideIcon; title: string; hint?: ReactNode; tone?: keyof typeof TITLE_TONES; className?: string; children?: ReactNode;
}) {
  return (
    <div className={cn("flex gap-3", hint ? "items-start" : "items-center", className)}>
      <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg", TITLE_TONES[tone])}><Icon size={18} /></span>
      <div className="min-w-0 flex-1">
        <h3 className={cn("text-[15px] font-semibold leading-snug", tone === "red" && "text-red-700 dark:text-red-400")}>{title}</h3>
        {hint && <p className="mt-0.5 text-xs leading-snug text-gray-500 dark:text-zinc-400">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

/** Long explanations stay folded behind this small toggle, so a settings
 *  card shows its title, status and control only until asked. */
export function DetailsToggle({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex h-8 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-500/10"
      >
        {open ? "Hide details" : "Details"}
        <ChevronDown size={14} className={cn("transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="mt-1 space-y-1.5 text-xs leading-relaxed text-gray-500 dark:text-zinc-400">{children}</div>}
    </div>
  );
}

/** Compact one-line choice: short labels, the picked one filled brand green.
 *  Explanations belong in a DetailsToggle, not inside the buttons. */
export function Segmented<T extends string>({ value, options, onChange, ariaLabel, className }: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn("flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 dark:bg-night-800", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-9 flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium leading-tight transition disabled:cursor-not-allowed disabled:opacity-40",
            value === o.value
              ? "bg-brand-600 text-white shadow-sm dark:bg-brand-500"
              : "text-gray-600 hover:text-gray-900 dark:text-zinc-300 dark:hover:text-zinc-50"
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Progress from 0 to 1, with what is happening under it. */
export function ProgressBar({ value, label }: { value: number; label?: ReactNode }) {
  return (
    <div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-night-700">
        <div className="h-full bg-brand-600 transition-[width] dark:bg-brand-500 duration-300 ease-out" style={{ width: `${Math.round(value * 100)}%` }} />
      </div>
      {label && <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">{label}</p>}
    </div>
  );
}

/** An on / off switch. */
export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (on: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={cn("relative h-6 w-11 shrink-0 rounded-full disabled:cursor-not-allowed disabled:opacity-50", on ? "bg-brand-600 dark:bg-brand-500" : "bg-gray-300 dark:bg-night-700")}>
      <span className={cn("absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-out", on && "translate-x-[1.125rem]")} />
    </button>
  );
}

export function Button({ children, onClick, type = "button", variant = "primary", disabled, className, size, title, popoverTarget, "aria-label": ariaLabel, "aria-haspopup": ariaHaspopup }: {
  children: ReactNode; onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void; type?: "button" | "submit";
  /** Opens the popover with this id (a small menu), as ActionsMenu does. */
  popoverTarget?: string; "aria-haspopup"?: React.AriaAttributes["aria-haspopup"];
  variant?: "primary" | "secondary" | "danger" | "ghost"; disabled?: boolean; className?: string;
  size?: "sm" | "md";
  /** For an icon-only button: what it does, for screen readers and on hover. */
  title?: string; "aria-label"?: string;
}) {
  const variants = {
    primary: "bg-brand-600 text-white shadow-sm shadow-brand-600/20 hover:bg-brand-700 disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none dark:shadow-none dark:disabled:bg-night-800 dark:disabled:text-zinc-500",
    secondary: "border border-gray-300 bg-white text-gray-700 shadow-sm hover:bg-gray-50 disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-200 dark:shadow-none dark:hover:border-night-700 dark:hover:bg-night-750 dark:disabled:border-night-750 dark:disabled:bg-night-900 dark:disabled:text-zinc-500",
    danger: "bg-red-600 text-white shadow-sm shadow-red-600/20 hover:bg-red-700 disabled:bg-rose-100 disabled:text-rose-400 disabled:shadow-none dark:shadow-none dark:disabled:bg-red-500/10 dark:disabled:text-red-300/50",
    ghost: "text-gray-600 hover:bg-gray-100 disabled:text-gray-300 dark:text-zinc-300 dark:hover:bg-night-800 dark:hover:text-zinc-50 dark:disabled:text-zinc-600",
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      popoverTarget={popoverTarget}
      aria-label={ariaLabel}
      aria-haspopup={ariaHaspopup}
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap rounded-lg font-medium leading-tight [&>svg]:shrink-0 disabled:cursor-not-allowed disabled:active:scale-100",
        size === "sm" ? "h-9 px-3 text-xs" : "h-10 px-4 text-sm",
        variants[variant],
        className
      )}
    >
      {children}
    </button>
  );
}

export function Input({ label, error, ...props }: {
  label?: string; error?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block min-w-0 max-w-full">
      {label && <span className="mb-1 block text-sm font-medium leading-snug text-gray-700 dark:text-zinc-300">{label}</span>}
      <input
        {...props}
        className={cn(
          "h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-base leading-tight text-gray-900 outline-none placeholder:text-gray-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-brand-400 dark:focus:ring-brand-500/25 dark:disabled:bg-night-900 dark:disabled:text-zinc-500 sm:text-sm",
          props.className
        )}
      />
      {error && <span className="mt-1 block text-xs leading-snug text-red-600 dark:text-red-400">{error}</span>}
    </label>
  );
}

export function Select({ label, children, ...props }: {
  label?: string; children: ReactNode;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="block min-w-0 max-w-full">
      {label && <span className="mb-1 block text-sm font-medium leading-snug text-gray-700 dark:text-zinc-300">{label}</span>}
      <select
        {...props}
        className={cn(
          "h-10 w-full min-w-0 max-w-full truncate rounded-lg border border-gray-300 bg-white px-3 text-base leading-tight text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:focus:border-brand-400 dark:focus:ring-brand-500/25 dark:disabled:bg-night-900 dark:disabled:text-zinc-500 sm:text-sm",
          props.className
        )}
      >
        {children}
      </select>
    </label>
  );
}

export function Badge({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-[1.4] [word-break:keep-all]", STATUS_COLORS[status] ?? "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-300")}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

/** `footer` holds the form's buttons: it stays at the foot of the dialog while a long form
 *  scrolls above it, so Save is never below the screen. */
export function Modal({ open, onClose, title, children, wide, footer, compact }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; footer?: ReactNode; compact?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-navy-950/60 backdrop-blur-[2px] dark:bg-black/70 sm:items-center sm:p-4">
      <div
        className={cn(
          "animate-modal-in flex max-h-[calc(100dvh-1rem)] w-full flex-col rounded-t-2xl bg-white shadow-2xl ring-1 ring-black/5 dark:bg-night-850 dark:ring-night-750 sm:max-h-[92vh] sm:rounded-2xl",
          wide ? "sm:max-w-3xl" : "sm:max-w-lg"
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain", compact ? "p-3 sm:p-4" : "p-4 sm:p-5", footer ? "pb-3 sm:pb-3" : "pb-[max(1rem,env(safe-area-inset-bottom))]")}>
          <div className={cn("flex items-center justify-between", compact ? "mb-2" : "mb-4")}>
            <h2 className={cn("min-w-0 pr-2 font-semibold leading-snug text-gray-900 dark:text-zinc-100", compact ? "text-sm" : "text-base sm:text-lg")}>{title}</h2>
            <button onClick={onClose} aria-label="Close" className={cn("flex shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:text-zinc-400 dark:hover:bg-night-800 dark:hover:text-zinc-100", compact ? "h-8 w-8" : "h-9 w-9")}>
              <X size={compact ? 16 : 18} />
            </button>
          </div>
          {children}
        </div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-gray-100 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-night-750 sm:px-5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/** The table as shown, as CSV: its headings and each row's cells as text (a cell's lines
 *  joined with " · "), without the buttons column. Amounts written "1,500" or "-1,500 MMK"
 *  become 1500 / -1500 so a spreadsheet reads them as numbers. */
function tableToCsv(table: HTMLTableElement, skipLast: boolean): string {
  const cell = (el: Element) => {
    const text = ((el as HTMLElement).innerText ?? el.textContent ?? "").split(/\n+/).map((t) => t.trim()).filter(Boolean).join(" · ");
    const amount = /^([-+]?[\d,]+(\.\d+)?)( ?(MMK|THB|USD|Ks|ကျပ်))?$/.exec(text);
    const plain = amount ? amount[1].replace(/,/g, "") : text;
    return /[",\r\n]/.test(plain) ? `"${plain.replace(/"/g, '""')}"` : plain;
  };
  const line = (cells: Element[]) => (skipLast ? cells.slice(0, -1) : cells).map(cell).join(",");
  const head = line([...table.querySelectorAll("thead th")]);
  const rows = [...table.querySelectorAll("tbody > tr")].map((tr) => [...tr.children]).filter((c) => c.length > 1).map(line);
  return "﻿" + [head, ...rows].join("\r\n") + "\r\n";
}

export function Table({ headers, children, rightAlign, csv, grid, dense, hideOnMobile }: {
  headers: string[]; children: ReactNode; rightAlign?: number[];
  /** Column indexes hidden below `sm` (the cells need the same `hidden sm:table-cell`). */
  hideOnMobile?: number[];
  /** Rows and columns on a phone too (like Excel, scrolling sideways), instead of a card
   *  per row. */
  grid?: boolean;
  /** Shorter header cells, for a list that should read like a spreadsheet. */
  dense?: boolean;
  /** An Export CSV link under the table, saving the rows as shown; the file is named after
   *  the page unless a name is given. False for tables that are not a list worth saving. */
  csv?: string | false;
}) {
  // A last column with no heading holds the row's buttons (Voucher, Edit, Mark as paid…).
  const actions = headers.length > 1 && headers[headers.length - 1] === "";
  const ref = useRef<HTMLTableElement>(null);
  // On a phone each row is shown as a card (globals.css, .rtable), and each cell needs its
  // column's name beside it. The names are read from the header cells as shown, so they
  // follow the Myanmar / English switch, and are put back whenever the rows change.
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    const label = () => {
      const names = [...table.querySelectorAll("thead th")].map((th) => th.textContent?.trim() ?? "");
      const heading = names.findIndex((n) => n !== "");
      table.querySelectorAll("tbody > tr").forEach((tr) => {
        [...tr.children].forEach((td, i) => {
          const name = names[i] ?? "";
          if (name && i !== heading) td.setAttribute("data-label", name); else td.removeAttribute("data-label");
          if (i === heading) td.setAttribute("data-heading", ""); else td.removeAttribute("data-heading");
        });
      });
    };
    label();
    const watch = new MutationObserver(label);
    watch.observe(table, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, []);
  // "Saved" shows on the button for a moment after the file is made.
  const [csvSaved, setCsvSaved] = useState(false);
  function exportCsv() {
    const table = ref.current;
    if (!table) return;
    setCsvSaved(true);
    setTimeout(() => setCsvSaved(false), 1800);
    const page = window.location.pathname.split("/").filter(Boolean).slice(0, 2).join("-") || "dashboard";
    const name = `${csv || page}-${new Date().toISOString().slice(0, 10)}.csv`;
    const url = URL.createObjectURL(new Blob([tableToCsv(table, actions)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <div className="min-w-0">
    <div className={cn(!grid && "rtable-wrap", "max-w-full overscroll-x-contain overflow-x-auto rounded-xl border border-gray-200/80 bg-white dark:border-night-750 dark:bg-night-850")}>
      <table ref={ref} className={cn(grid ? "grid-table whitespace-nowrap" : "rtable", dense ? "text-xs" : "text-[13px] leading-[1.35]", "w-full", actions && "has-actions")}>
        <thead>
          <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs text-gray-500 dark:border-night-750 dark:bg-night-900 dark:text-zinc-400">
            {headers.map((h, i) => (
              <th key={h + i} className={cn(dense ? "px-1.5 py-1 text-[10px]" : "px-2 py-1.5 text-[11px]", "font-semibold leading-tight", rightAlign?.includes(i) && "text-right", hideOnMobile?.includes(i) && "hidden sm:table-cell")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 bg-white dark:divide-night-800 dark:bg-night-850">
          {children}
        </tbody>
      </table>
    </div>
    {csv !== false && (
      <div className="no-print mt-2 flex justify-start sm:justify-end">
        <button type="button" onClick={exportCsv}
          className={cn(
            "inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium shadow-sm",
            csvSaved
              ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
              : "border-gray-300 bg-white text-gray-700 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:shadow-none dark:hover:border-brand-500 dark:hover:bg-night-800 dark:hover:text-brand-300"
          )}>
          {csvSaved ? <Check size={14} /> : <Download size={14} />}
          {csvSaved ? "Saved" : "Export CSV"}
        </button>
      </div>
    )}
    </div>
  );
}

/** The outline used for every "Export CSV" control, so lists don't mix a green button with a white one. */
export const exportButtonClass =
  "inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 shadow-sm hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 dark:border-night-700 dark:bg-night-850 dark:text-zinc-200 dark:shadow-none dark:hover:border-brand-500 dark:hover:bg-night-800 dark:hover:text-brand-300";

export function Empty({ message, actionLabel, onAction }: { message: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
      <p className="max-w-sm text-sm leading-relaxed text-gray-500 dark:text-zinc-400">{message}</p>
      {actionLabel && onAction && <Button onClick={onAction}>{actionLabel}</Button>}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <div role="status" aria-label="Loading" className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-brand-600 dark:border-night-700 dark:border-t-brand-400" />
    </div>
  );
}

/** Multi-line field, same border/focus as Input and Select. */
export function Textarea({ label, error, ...props }: {
  label?: string; error?: string;
} & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className="block min-w-0 max-w-full">
      {label && <span className="mb-1 block text-sm font-medium leading-snug text-gray-700 dark:text-zinc-300">{label}</span>}
      <textarea
        {...props}
        className={cn(
          "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base leading-relaxed text-gray-900 outline-none placeholder:text-gray-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400 dark:border-night-700 dark:bg-night-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-brand-400 dark:focus:ring-brand-500/25 dark:disabled:bg-night-900 dark:disabled:text-zinc-500 sm:text-sm",
          props.className
        )}
      />
      {error && <span className="mt-1 block text-xs leading-snug text-red-600 dark:text-red-400">{error}</span>}
    </label>
  );
}

/** A one-line status pill for ad-hoc labels (Badge is for record statuses). */
export function Pill({ children, tone = "gray", className }: {
  children: ReactNode; tone?: "gray" | "green" | "red" | "amber" | "blue"; className?: string;
}) {
  const tones = {
    gray: "bg-gray-100 text-gray-600 dark:bg-night-800 dark:text-zinc-300",
    green: "bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300",
    red: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300",
    amber: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
    blue: "bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300",
  };
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium leading-[1.4] [word-break:keep-all]", tones[tone], className)}>
      {children}
    </span>
  );
}

/** Loading placeholder block; size it with className (h-4 w-24, …). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-gray-200/80 dark:bg-night-800", className)} />;
}

// ---- toast ----
interface Toast { id: number; message: string; kind: "success" | "error" }
const ToastCtx = createContext<{ push: (m: string, k?: "success" | "error") => void }>({ push: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((message: string, kind: "success" | "error" = "success") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, kind }]);
    // Every confirmation in the app already comes through here, so this is the one place
    // that makes them all audible — the counter hears the outcome without looking up.
    if (kind === "success") playSuccess();
    else playError();
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  // Stable value: push never changes, and a fresh object here re-rendered
  // every useToast() consumer each time a toast appeared or expired.
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-20 left-1/2 z-[60] flex w-full max-w-sm -translate-x-1/2 flex-col gap-2 px-4 sm:bottom-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "animate-toast-in pointer-events-auto flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium leading-snug text-white shadow-lg ring-1 ring-black/5 dark:ring-white/10",
              t.kind === "success" ? "bg-brand-600" : "bg-red-600"
            )}
          >
            {t.kind === "success" ? <Check size={16} className="mt-0.5 shrink-0" /> : <X size={16} className="mt-0.5 shrink-0" />}
            <span className="min-w-0 break-words">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}

export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel, danger }: {
  open: boolean; onClose: () => void; onConfirm: () => void;
  title: string; message: ReactNode; confirmLabel?: string; danger?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} onClick={() => { onConfirm(); onClose(); }}>
          {confirmLabel ?? "Confirm"}
        </Button>
      </>}>
      <div className="text-sm leading-relaxed text-gray-600 dark:text-zinc-300">{message}</div>
    </Modal>
  );
}
