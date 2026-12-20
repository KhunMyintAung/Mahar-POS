"use client";

import { useState } from "react";
import { Store } from "lucide-react";
import { useAuth } from "@/components/AppShell";
import { Button, Card, CardTitle, Switch, useToast } from "@/components/ui";
import { api } from "@/lib/client";
import { PARTNER_SHOP_SETTINGS_KEY, parsePartnerShopSettings } from "@/lib/partnerShopSettings";

export function PartnerShopSettingsCard() {
  const { me, refreshAuth } = useAuth();
  const [draft, setDraft] = useState(() => parsePartnerShopSettings(me?.partnerShops));
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  const saved = parsePartnerShopSettings(me?.partnerShops);
  const changed = draft.enabled !== saved.enabled || draft.approvalRequired !== saved.approvalRequired;

  async function save() {
    setBusy(true);
    try {
      await api("/api/v1/settings", { method: "PUT", body: { key: PARTNER_SHOP_SETTINGS_KEY, value: draft } });
      await refreshAuth();
      push("Settings saved");
    } catch (error) {
      push(error instanceof Error ? error.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-2">
      <CardTitle icon={Store} title="Partner Shops" />
      <div className="flex min-h-8 items-center justify-between gap-3 text-sm">
        <span>Partner Shops ဖွင့်မည်</span>
        <Switch on={draft.enabled} disabled={busy} label="Partner Shops ဖွင့်မည်"
          onChange={(enabled) => setDraft({ ...draft, enabled })} />
      </div>
      {draft.enabled && <div className="flex min-h-8 items-center justify-between gap-3 text-sm">
        <span>အလုပ်အသစ်တိုင်း အတည်ပြုချက် တောင်းမည်</span>
        <Switch on={draft.approvalRequired} disabled={busy} label="အလုပ်အသစ်တိုင်း အတည်ပြုချက် တောင်းမည်"
          onChange={(approvalRequired) => setDraft({ ...draft, approvalRequired })} />
      </div>}
      {changed && <Button size="sm" disabled={busy} onClick={save}>Save</Button>}
    </Card>
  );
}
