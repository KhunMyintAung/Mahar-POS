"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import { Button, Card, Input, ProgressBar, useToast } from "@/components/ui";
import { useAuth } from "@/components/AppShell";
import type { OnboardingStepKey } from "@/lib/onboarding";

interface Status {
  show: boolean;
  complete: boolean;
  progress: { done: number; total: number };
  steps: { key: OnboardingStepKey; done: boolean }[];
  sampleCount: number;
  itemCount: number;
  phoneShop: boolean;
}

const STEP_TEXT: Record<OnboardingStepKey, { title: string; href: string; cta: string }> = {
  item: { title: "ပစ္စည်း ထည့်မည်", href: "/items", cta: "ပစ္စည်းများ" },
  sale: { title: "အရောင်း စမ်းမည်", href: "/pos", cta: "POS ဖွင့်မည်" },
  repair: { title: "Repair လက်ခံမည်", href: "/repairs?new=1", cta: "လက်ခံမည်" },
};

/** Short first-run guide: item, sale, and repair for phone shops. Each step
 *  ticks itself from real data; Close is always there and stays closed. */
export function OnboardingWizard() {
  const { hasPerm, defaultBranchId } = useAuth();
  const { push } = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("10");

  const load = useCallback(() => {
    api<Status>("/api/v1/onboarding").then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(load, [load]);

  async function act(body: Record<string, unknown>, ok?: string) {
    setBusy(true);
    try {
      setStatus(await api<Status>("/api/v1/onboarding", { method: "POST", body }));
      if (ok) push(ok, "success");
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    } finally {
      setBusy(false);
    }
  }

  async function quickAdd() {
    if (!name.trim() || !price.trim()) return;
    setBusy(true);
    try {
      const item = await api<{ id: string }>("/api/v1/items", {
        method: "POST",
        body: { name: name.trim(), sellingPrice: price.trim(), costPrice: "0", trackStock: true },
      });
      const n = Number.parseInt(qty, 10);
      if (defaultBranchId && Number.isInteger(n) && n > 0) {
        await api("/api/v1/stock", {
          method: "POST",
          body: { itemId: item.id, branchId: defaultBranchId, quantity: n, reasonType: "CORRECTION", reason: "အစလက်ကျန်" },
        });
      }
      setName(""); setPrice("");
      push("ပစ္စည်း ထည့်ပြီးပါပြီ", "success");
      load();
    } catch (e) {
      push(e instanceof Error ? e.message : "မအောင်မြင်ပါ", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!status?.show) return null;

  const closeButton = (
    <button
      type="button" disabled={busy} aria-label="ပိတ်မည်" title="ပိတ်မည်"
      onClick={() => act({ action: "dismiss" })}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base text-gray-500 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-night-800"
    >
      ×
    </button>
  );

  if (status.complete) {
    return (
      <Card className="border-brand-200 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-bold">ဆိုင်စတင်ရန် အဆင်သင့် ဖြစ်ပါပြီ</div>
          <div className="flex items-center gap-1">
            <Button size="sm" disabled={busy} onClick={() => act({ action: "complete" })}>ကောင်းပါပြီ</Button>
            {closeButton}
          </div>
        </div>
      </Card>
    );
  }

  const next = status.steps.find((s) => !s.done);

  return (
    <Card className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-sm font-bold">ဆိုင် စတင်ရန်</div>
        <div className="flex items-center gap-1">
          <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
            {status.progress.done}/{status.progress.total} ပြီးပြီ
          </span>
          {closeButton}
        </div>
      </div>
      <ProgressBar value={(status.progress.done / status.progress.total) * 100} />

      <ol className="space-y-1.5">
        {status.steps.map((step, i) => {
          const text = STEP_TEXT[step.key];
          const isNext = next?.key === step.key;
          return (
            <li
              key={step.key}
              className={`flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2 ${
                isNext
                  ? "border-brand-300 bg-brand-50/70 dark:border-brand-500/40 dark:bg-brand-500/10"
                  : "border-gray-100 dark:border-night-750"
              }`}
            >
              <span
                aria-hidden
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  step.done
                    ? "bg-brand-600 text-white"
                    : "bg-gray-100 text-gray-500 dark:bg-night-800 dark:text-zinc-400"
                }`}
              >
                {step.done ? "✓" : i + 1}
              </span>
              <span className={`min-w-0 flex-1 truncate text-sm font-medium ${step.done ? "text-gray-400 line-through dark:text-zinc-500" : ""}`}>
                {text.title}
              </span>
              {!step.done && (
                <Link
                  href={text.href}
                  className="inline-flex min-h-9 items-center rounded-full bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700"
                >
                  {text.cta}
                </Link>
              )}
            </li>
          );
        })}
      </ol>

      {hasPerm("item.manage") && status.itemCount === 0 && (
        <div className="space-y-2 rounded-xl bg-gray-50 p-2.5 dark:bg-night-800/60">
          <div className="text-xs font-bold">ပစ္စည်း မြန်မြန် ထည့်ရန်</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_8rem_6rem_auto]">
            <Input aria-label="ပစ္စည်းအမည်" placeholder="ပစ္စည်းအမည်" value={name} onChange={(e) => setName(e.target.value)} className="col-span-2 sm:col-span-1" />
            <Input aria-label="ရောင်းဈေး" placeholder="ရောင်းဈေး" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} />
            <Input aria-label="လက်ကျန်" placeholder="လက်ကျန်" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
            <Button disabled={busy || !name.trim() || !price.trim()} onClick={quickAdd}>ထည့်မည်</Button>
          </div>
          <button
            type="button" disabled={busy}
            onClick={() => act({ action: "sample" }, "နမူနာ ပစ္စည်း ထည့်ပြီးပါပြီ")}
            className="min-h-9 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"
          >
            စမ်းကြည့်ရန် နမူနာ ပစ္စည်း ၃ မျိုး ထည့်မည်
          </button>
        </div>
      )}

      {hasPerm("item.manage") && status.sampleCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-zinc-400">
          <span>နမူနာ ပစ္စည်း {status.sampleCount} မျိုး ရှိသည် — စမ်းပြီးရင် ဖျက်နိုင်ပါတယ်</span>
          <button
            type="button" disabled={busy}
            onClick={() => act({ action: "delete-sample" }, "နမူနာ ပစ္စည်း ဖျက်ပြီးပါပြီ")}
            className="min-h-9 rounded-full px-2 font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
          >
            နမူနာ အားလုံး ဖျက်မည်
          </button>
        </div>
      )}
    </Card>
  );
}
