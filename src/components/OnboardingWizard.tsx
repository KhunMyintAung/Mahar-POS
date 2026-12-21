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
  steps: { key: OnboardingStepKey; done: boolean; skipped: boolean; optional: boolean }[];
  sampleCount: number;
  itemCount: number;
}

const STEP_TEXT: Record<OnboardingStepKey, { title: string; hint: string; href: string; cta: string }> = {
  shop: { title: "ဆိုင် အချက်အလက်", hint: "ဆိုင်အမည်၊ ဖုန်း၊ လိပ်စာ ဖြည့်ပါ", href: "/settings", cta: "ဖြည့်မည်" },
  item: { title: "ပစ္စည်း ပထမဆုံး ထည့်မည်", hint: "အောက်မှာ မြန်မြန် ထည့်နိုင်ပါတယ်", href: "/items", cta: "ပစ္စည်းများ" },
  stock: { title: "လက်ကျန် ထည့်မည်", hint: "ရောင်းရန် လက်ကျန် ရှိရပါမယ်", href: "/items", cta: "လက်ကျန်" },
  sale: { title: "ပထမဆုံး အရောင်း စမ်းမည်", hint: "POS မှာ တစ်ခါ ရောင်းကြည့်ပါ", href: "/pos", cta: "POS ဖွင့်မည်" },
  staff: { title: "ဝန်ထမ်း ထည့်မည်", hint: "မလိုရင် ကျော်နိုင်ပါတယ်", href: "/users", cta: "ထည့်မည်" },
  online: { title: "Online Shop ဖွင့်မည်", hint: "ဝယ်သူ တိုက်ရိုက် မှာနိုင်ပါမယ်", href: "/online-shop", cta: "ဖွင့်မည်" },
  telegram: { title: "Telegram ချိတ်မည်", hint: "အရောင်း အသိပေးချက် ရပါမယ်", href: "/telegram", cta: "ချိတ်မည်" },
};

/** Step-by-step first-run guide on the dashboard. Each step ticks itself from the
 *  shop's real data; "နောက်မှ" hides it for good, optional steps can be skipped. */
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

  if (status.complete) {
    return (
      <Card className="border-brand-200 bg-brand-50 dark:border-brand-500/30 dark:bg-brand-500/10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold">ဆိုင်စတင်ရန် အဆင်သင့် ဖြစ်ပါပြီ</div>
            <div className="text-xs text-gray-500 dark:text-zinc-400">အဆင့်အားလုံး ပြီးပါပြီ။ အရောင်း စတင်နိုင်ပါပြီ။</div>
          </div>
          <Button size="sm" disabled={busy} onClick={() => act({ action: "complete" })}>ကောင်းပါပြီ</Button>
        </div>
      </Card>
    );
  }

  const next = status.steps.find((s) => !s.done && !s.skipped);

  return (
    <Card className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-bold">ဆိုင် စတင်ရန် လမ်းညွှန်</div>
          <div className="text-xs text-gray-500 dark:text-zinc-400">
            တစ်ဆင့်ချင်း လုပ်သွားပါ — ပြီးသွားရင် အလိုအလျောက် အမှတ်ခြစ်ပါမယ်
          </div>
        </div>
        <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold text-brand-700 dark:bg-brand-500/15 dark:text-brand-300">
          {status.progress.done}/{status.progress.total} ပြီးပြီ
        </span>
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
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-sm font-medium ${step.done ? "text-gray-400 line-through dark:text-zinc-500" : ""}`}>
                  {text.title}
                  {step.optional && <span className="ml-1.5 text-xs font-normal text-gray-400">ရွေးချယ်နိုင်</span>}
                  {step.skipped && <span className="ml-1.5 text-xs font-normal text-gray-400">ကျော်ထားသည်</span>}
                </span>
                {!step.done && <span className="block truncate text-xs text-gray-500 dark:text-zinc-400">{text.hint}</span>}
              </span>
              {!step.done && !step.skipped && (
                <>
                  <Link
                    href={text.href}
                    className="inline-flex min-h-9 items-center rounded-full bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700"
                  >
                    {text.cta}
                  </Link>
                  {step.optional && (
                    <button
                      type="button" disabled={busy}
                      onClick={() => act({ action: "skip", step: step.key })}
                      className="min-h-9 rounded-full px-2 text-xs font-medium text-gray-500 hover:bg-gray-50 dark:text-zinc-400 dark:hover:bg-night-800"
                    >
                      ကျော်မည်
                    </button>
                  )}
                </>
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

      {hasPerm("settings.manage") && (
        <div className="text-right">
          <button
            type="button" disabled={busy}
            onClick={() => act({ action: "dismiss" })}
            className="min-h-9 rounded-full px-2 text-xs font-medium text-gray-500 hover:bg-gray-50 dark:text-zinc-400 dark:hover:bg-night-800"
          >
            နောက်မှ လုပ်မည်
          </button>
        </div>
      )}
    </Card>
  );
}
