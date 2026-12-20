"use client";

import { useState } from "react";
import { MaharLogo } from "@/components/MaharLogo";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { Button, Card, Input, Select, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import { SELECTABLE_BUSINESS_CATEGORIES, BUSINESS_CATEGORY_LABELS } from "@/lib/modules";

/** The one question signing up through Google cannot answer.
 *
 *  Google supplies a name and an email, so the registration form's other fields are not
 *  worth asking for — but nothing about a Google account says whether this is a mini mart or
 *  a mobile shop, and that choice is what decides which modules appear. Left unasked, a new
 *  account lands on a default that fits nobody in particular.
 */
export default function WelcomePage() {
  const router = useRouter();
  const { me, refreshAuth } = useAuth();
  const { push } = useToast();
  const [businessName, setBusinessName] = useState("");
  const [category, setCategory] = useState("");
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!category || !city.trim()) return;
    setBusy(true);
    try {
      await api("/api/v1/settings/category", {
        method: "POST",
        body: {
          category,
          // Left out when untouched, so the name Google gave is kept rather than blanked.
          businessName: businessName.trim() || undefined,
          city: city.trim(),
        },
      });
      // The shell decides which sections to show from this, so it has to be re-read
      // before leaving — otherwise the new modules are missing until a reload.
      await refreshAuth();
      router.push("/");
    } catch (error) {
      push(error instanceof Error ? error.message : "Could not save", "error");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg pb-2">
      <Card>
        <div className="mb-4 flex flex-col items-center gap-1.5 pt-1 text-center">
          <div className="rounded-2xl bg-white p-1.5 ring-1 ring-gray-100 dark:ring-night-750">
            <MaharLogo size={44} />
          </div>
          <h1 className="max-w-full break-words text-lg font-bold leading-snug">Welcome{me?.user.name ? `, ${me.user.name}` : ""}</h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400">
            One question, so the app only shows what you use.
          </p>
        </div>

        <div className="space-y-3">
          <Input
            label="Business name"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder={me?.user.name ?? "Your business"}
          />
          <Input
            label="City / Town"
            value={city}
            onChange={(e) => setCity(e.target.value)}
            autoComplete="address-level2"
            maxLength={80}
          />
          <Select
            label="What is this for?"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">Choose one…</option>
            {SELECTABLE_BUSINESS_CATEGORIES.map((key) => (
              <option key={key} value={key}>
                {BUSINESS_CATEGORY_LABELS[key]}
              </option>
            ))}
          </Select>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            You can change any of this later in Settings.
          </p>

          <Button onClick={save} disabled={busy || !category || !city.trim()} className="w-full">
            {busy ? "Setting up…" : "Continue"}
          </Button>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="min-h-9 w-full rounded-lg text-center text-sm font-medium text-gray-500 hover:bg-gray-50 hover:text-brand-600 dark:text-zinc-400 dark:hover:bg-night-800 dark:hover:text-brand-300"
          >
            Skip for now
          </button>
        </div>
      </Card>
    </div>
  );
}
