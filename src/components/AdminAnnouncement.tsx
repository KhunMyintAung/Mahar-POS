"use client";

import { useEffect, useState } from "react";
import { Megaphone } from "lucide-react";
import { Button, ConfirmDialog, Segmented, cn } from "@/components/ui";
import { AdminPill, AdminSection, adminInput } from "@/components/AdminUi";
import { AnnouncementBar, type AnnouncementView } from "@/components/AnnouncementBanner";

const input = adminInput;

/** Edits the notice every shop sees at the top of the app. */
export function AdminAnnouncement() {
  const [a, setA] = useState<Omit<AnnouncementView, "version">>({ enabled: false, text: "", tone: "info", link: "", linkLabel: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmEnabled, setConfirmEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/admin/announcement", { cache: "no-store" }).then((r) => r.json()).then((b) => {
      if (b.ok && b.data) setA({ enabled: b.data.enabled, text: b.data.text, tone: b.data.tone, link: b.data.link ?? "", linkLabel: b.data.linkLabel ?? "" });
    }).catch(() => {});
  }, []);

  async function save(enabled: boolean) {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/admin/announcement", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...a, enabled, link: a.link ?? "", linkLabel: a.linkLabel ?? "" }) });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Failed");
      setA((x) => ({ ...x, enabled }));
      setMsg(enabled ? "ကြေညာချက် ဆိုင်အားလုံးထံ ရောက်ပါပြီ" : "ကြေညာချက် ဖျောက်ပြီးပါပြီ");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminSection icon={Megaphone} title="ကြေညာချက် banner" className="max-w-3xl"
      hint="ဝင်ရောက်ထားသော ဆိုင်အားလုံး၏ app ထိပ်မှာ ပြသည်။ ပိတ်ထားသူက ပိတ်နိုင်ပြီး စာပြောင်းလျှင် ပြန်ပေါ်မည်။"
      actions={<AdminPill tone={a.enabled ? "green" : "gray"}>{a.enabled ? "ပြသထား" : "ပိတ်ထား"}</AdminPill>}>
      <div className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">ကြေညာချက် စာသား</label>
          <textarea value={a.text} onChange={(e) => setA({ ...a, text: e.target.value })} rows={3} maxLength={500} placeholder="ဥပမာ — ယနေ့ ည ၁၀ နာရီ ၁၀ မိနစ်ခန့် System Update လုပ်ပါမည်။" className={cn(input, "h-auto py-2")} />
          <p className="mt-1 text-right text-[11px] tabular-nums text-gray-400 dark:text-zinc-500">{a.text.length} / 500</p>
        </div>
        <div>
          <span className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">အရောင်</span>
          <Segmented value={a.tone} ariaLabel="အရောင်"
            options={[{ value: "info", label: "အပြာ — သတင်း" }, { value: "success", label: "အစိမ်း — သတင်းကောင်း" }, { value: "warning", label: "အဝါ — သတိပေးချက်" }]}
            onChange={(tone) => setA({ ...a, tone })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">Link (မထည့်လည်း ရသည်)</label>
            <input value={a.link ?? ""} onChange={(e) => setA({ ...a, link: e.target.value })} placeholder="https://…" className={input} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-500 dark:text-zinc-400">Link စာသား</label>
            <input value={a.linkLabel ?? ""} onChange={(e) => setA({ ...a, linkLabel: e.target.value })} placeholder="ဥပမာ — ဆက်ဖတ်မည်" className={input} />
          </div>
        </div>
        {a.text.trim() && (
          <div>
            <div className="mb-1 text-xs font-medium text-gray-500 dark:text-zinc-400">နမူနာ</div>
            <AnnouncementBar a={{ ...a, version: "preview" }} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3 dark:border-night-800">
          <Button disabled={busy || !a.text.trim()} onClick={() => setConfirmEnabled(true)}>{a.enabled ? "ပြင်ဆင် ထုတ်ပြန်မည်" : "ထုတ်ပြန်မည်"}</Button>
          {a.enabled && <Button variant="secondary" disabled={busy} onClick={() => setConfirmEnabled(false)}>ဖျောက်မည်</Button>}
          {msg && <span className="text-sm text-gray-600 dark:text-zinc-300">{msg}</span>}
        </div>
      </div>
      <ConfirmDialog
        open={confirmEnabled !== null}
        onClose={() => setConfirmEnabled(null)}
        onConfirm={() => confirmEnabled !== null && void save(confirmEnabled)}
        title={confirmEnabled ? "ကြေညာချက် ထုတ်ပြန်မည်" : "ကြေညာချက် ဖျောက်မည်"}
        message={confirmEnabled ? "ဆိုင်အားလုံး၏ app ထိပ်မှာ ချက်ချင်း ပေါ်လာမည်။ ဆက်လုပ်မလား။" : "ဆိုင်အားလုံးထံမှ ချက်ချင်း ပျောက်သွားမည်။ ဆက်လုပ်မလား။"}
        confirmLabel={confirmEnabled ? "ထုတ်ပြန်မည်" : "ဖျောက်မည်"}
        danger={confirmEnabled === false}
      />
    </AdminSection>
  );
}
