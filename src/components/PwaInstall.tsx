"use client";

import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { cn } from "./ui";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

/** The event is caught by a script in the document head, because the browser fires it
 *  once and usually before this component exists. See src/app/layout.tsx. */
declare global {
  interface Window {
    __wnInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

/** Install button for the PWA this page belongs to. Defaults are the Mahar POS app;
 *  an Online Shop passes its own name/label and its own start address, so the shop
 *  installs as the shop (its manifest is on the shop page), not as Mahar POS.
 *  iOS Safari never fires beforeinstallprompt, so with iosHint the button instead
 *  tells the customer the Share → Add to Home Screen steps. */
export function PwaInstall({ compact = false, pill = false, label = "Install App", appName = "Mahar Mini POS", warmUrl = "/full-app", iosHint = "", serviceWorkerUrl = "" }: {
  compact?: boolean; pill?: boolean; label?: string; appName?: string; warmUrl?: string; iosHint?: string; serviceWorkerUrl?: string;
}) {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(true);
  const [ios, setIos] = useState(false);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    // A shop on maharpos.shop has no root worker; its own worker (scoped to the
    // shop address) is what makes Chrome offer the install at all.
    if (serviceWorkerUrl && "serviceWorker" in navigator) {
      navigator.serviceWorker.register(serviceWorkerUrl, { scope: warmUrl }).catch(() => {});
    }
    const frame = window.requestAnimationFrame(() => {
      setInstalled(isStandalone());
      setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
      // Whatever the head script has already caught, before any listener below runs.
      if (window.__wnInstallPrompt) {
        setInstallPrompt(window.__wnInstallPrompt);
        setInstalled(false);
      }
    });

    // Fired by the head script when it catches the event after this point.
    const onReady = () => {
      if (!window.__wnInstallPrompt) return;
      setInstallPrompt(window.__wnInstallPrompt);
      setInstalled(false);
    };
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
      setInstalled(false);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
      window.__wnInstallPrompt = null;
    };

    window.addEventListener("wn-install-ready", onReady);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("wn-install-ready", onReady);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [serviceWorkerUrl, warmUrl]);

  async function install() {
    if (!installPrompt) { setShowHint(true); return; }

    await fetch(warmUrl, { credentials: "same-origin" }).catch(() => {});
    await installPrompt.prompt();
    const result = await installPrompt.userChoice;
    if (result.outcome === "accepted") setInstalled(true);
    // A prompt can only be shown once, so drop the stored one either way.
    setInstallPrompt(null);
    window.__wnInstallPrompt = null;
  }

  if (installed || (!installPrompt && !(ios && iosHint))) return null;

  return (
    <span className="inline-flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={install}
        className={pill
          ? "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[#DCE3D8] bg-white px-5 font-semibold text-brand-700 dark:border-night-750 dark:bg-night-850 dark:text-brand-300"
          : cn(
              "inline-flex items-center justify-center gap-2 rounded-lg font-medium text-brand-600 transition hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950",
              compact ? "min-h-10 min-w-10 p-2" : "min-h-10 px-3 py-2 text-sm"
            )}
        title={`Install ${appName}`}
        aria-label={`Install ${appName}`}
      >
        <Download size={compact ? 18 : 17} />
        {!compact && <span>{label}</span>}
      </button>
      {showHint && iosHint && <span className="max-w-64 text-xs leading-relaxed text-[#6B7168] dark:text-zinc-400">{iosHint}</span>}
    </span>
  );
}
