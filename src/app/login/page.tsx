"use client";

import { useEffect, useState } from "react";
import { MaharLogo } from "@/components/MaharLogo";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Input, Card } from "@/components/ui";
import { PwaInstall } from "@/components/PwaInstall";
import { GoogleSignIn } from "@/components/GoogleSignIn";
import { PageToggles } from "@/components/ThemeToggle";
import { api } from "@/lib/client";
import { Eye, EyeOff, HardDrive } from "lucide-react";
import { isDeviceShop } from "@/lib/device";
import { useInstalledApp } from "@/lib/installedApp";
import { useDeviceShopAllowed } from "@/lib/deviceShopAllowed";
import { isChristmasSeason } from "@/lib/christmas";

/** The username is kept on this device so the next sign-in only needs the password, which
 *  the browser's own password manager saves (never this page). */
const REMEMBER_KEY = "mahar.login.username";

/** Google sends people back here with a reason when sign-in did not go through. Each one
 *  says what to do next rather than just reporting that it did not work. */
const SIGN_IN_ERRORS: Record<string, string> = {
  google_disabled: "That account has been disabled. Please contact your admin.",
  google_signup_failed: "Could not create an account from that Google address. Please try again.",
  google_unverified: "That Google address is not verified. Verify it with Google, then try again.",
  google_cancelled: "Google sign-in was cancelled.",
  google_state: "That sign-in link expired. Please try again.",
  google_failed: "Google sign-in could not be completed. Please try again.",
  google_unavailable: "Google sign-in is not set up for this site.",
  locked: "Account is locked. Try again shortly.",
};

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [shown, setShown] = useState(false);
  const [remember, setRemember] = useState(true);
  const installed = useInstalledApp();
  const deviceShopAllowed = useDeviceShopAllowed();

  useEffect(() => {
    // Read straight from the URL rather than through useSearchParams, which would make
    // this page dynamic and need a Suspense boundary for one query parameter. Deferred (a
    // timeout, which also runs in a background tab) so it is an ordinary update, not one during mount.
    const timer = window.setTimeout(() => {
      // A shop kept on this device has no sign-in: it opens.
      if (isDeviceShop()) return window.location.replace("/");
      const reason = new URLSearchParams(window.location.search).get("error");
      if (reason) setError(SIGN_IN_ERRORS[reason] ?? "Sign-in failed. Please try again.");
      try {
        const saved = window.localStorage.getItem(REMEMBER_KEY);
        if (saved) setUsername((current) => current || saved);
      } catch {}
    });
    return () => window.clearTimeout(timer);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api("/api/v1/auth/login", { method: "POST", body: { username, password } });
      try {
        if (remember) window.localStorage.setItem(REMEMBER_KEY, username.trim());
        else window.localStorage.removeItem(REMEMBER_KEY);
      } catch {}
      // Only an OAuth consent return is honoured as a post-login destination;
      // anything else in `next` (an open-redirect attempt) lands on home.
      const next = new URLSearchParams(window.location.search).get("next");
      router.push(next && next.startsWith("/oauth/") ? next : "/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className={`relative flex min-w-0 w-full flex-1 items-center justify-center overflow-x-hidden p-4 pt-16 ${isChristmasSeason() ? "bg-gradient-to-b from-[#E9F6EF] via-[#DDF1E6] to-[#F3EFE4] dark:from-[#12241B] dark:via-[#16281E] dark:to-[#1E2118]" : ""}`}>
      {isChristmasSeason() && <div aria-hidden className="christmas-snow absolute inset-0" />}
      <PageToggles className="absolute right-4 top-4 z-10" />
      <Card className="relative w-full max-w-sm">
        {isChristmasSeason() && (
          <div className="-mx-1 mb-4 overflow-hidden rounded-xl bg-gradient-to-r from-[#2E9E63] via-[#3FAE72] to-[#C4554D] px-3 py-2.5 text-center text-white">
            <div aria-hidden className="mb-1 flex justify-center gap-2">
              {["#F7941D", "#fff", "#FBBF24", "#fff", "#F7941D"].map((c, i) => (
                <span key={i} className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />
              ))}
            </div>
            <p className="text-sm font-bold leading-snug">ခရစ္စမတ် ကြိုဆိုပါတယ်</p>
            <p className="text-xs text-white/85">Merry Christmas — Mahar POS မှ ကြိုဆိုပါတယ်</p>
          </div>
        )}
        <div className="mb-6 flex flex-col items-center gap-2 pt-5">
          <div className="rounded-2xl bg-brand-50 p-1.5 ring-1 ring-brand-100 dark:bg-brand-500/15 dark:ring-brand-500/25">
            <MaharLogo size={56} />
          </div>
          <h1 className="text-xl font-bold">Mahar Mini POS</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">Sign in to your account</p>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <Input label="Username or email" error={username.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username.trim()) ? "Enter a valid email address" : undefined} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" />
          <div className="relative">
            <Input label="Password" type={shown ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="pr-10" />
            <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "Hide password" : "Show password"}
              className="absolute bottom-0 right-0 flex h-11 w-10 sm:h-10 items-center justify-center text-gray-500 hover:text-gray-800 dark:hover:text-gray-200">
              {shown ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember my username
            </label>
            <Link className="shrink-0 text-sm text-gray-500 hover:text-brand-600" href="/forgot-password">Forgot password?</Link>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          {!error && Boolean(username) !== Boolean(password) && (
            <p className="text-xs text-gray-500">{username ? "Enter your password" : "Enter your username or email"}</p>
          )}
          <Button type="submit" disabled={loading || !username || !password} className="w-full">
            {loading ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <GoogleSignIn />

        <p className="mt-5 text-center text-sm text-gray-500 dark:text-gray-400">
          New to Mahar Mini POS?{" "}
          <Link className="font-medium text-brand-600 hover:text-brand-700" href="/register">
            Create a free account
          </Link>
        </p>
        {/* "This device only": only on a device the owner turned it on for (Settings → Account). */}
        {installed && deviceShopAllowed && (
          <Link href="/device-setup" className="mt-4 flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2.5 text-left text-sm hover:border-brand-300 dark:border-gray-700">
            <HardDrive size={20} className="shrink-0 text-gray-500" />
            <span>
              <span className="block font-medium">{"No internet at the shop?"}</span>
              <span className="block text-xs text-gray-500">{"Use on this device only: no account, works offline."}</span>
            </span>
          </Link>
        )}
        <div className="mt-3 flex justify-center">
          <PwaInstall />
        </div>
        <div className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 border-t border-gray-100 pt-4 text-sm dark:border-gray-800">
          <a className="text-gray-500 hover:text-brand-600" href="https://maharpos.shop">Home page</a>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- /manual is a route handler serving plain HTML */}
          <a className="text-gray-500 hover:text-brand-600" href="/manual">User manual</a>
        </div>
      </Card>
    </main>
  );
}
