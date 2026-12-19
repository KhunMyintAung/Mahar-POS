"use client";

import { HandCoins } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/AppShell";
import { Button, Card, CardTitle, Input, Select, Switch, useToast } from "@/components/ui";
import { api } from "@/lib/client";
import { pawnSettingsSchema, type PawnSettings } from "@/lib/pawnTerms";

function toForm(settings: PawnSettings) {
  return {
    enabled: settings.enabled,
    earlyRate: String(settings.earlyRateBps / 100), monthlyRate: String(settings.monthlyRateBps / 100),
    earlyDays: String(settings.earlyDays), termDays: settings.termDays === null ? null : String(settings.termDays),
    limit: settings.advanceLimitBps === null ? null : String(settings.advanceLimitBps / 100), termsNote: settings.termsNote,
  };
}

export function PawnSettingsCard() {
  const { refreshAuth } = useAuth();
  const { push } = useToast();
  const [savedSettings, setSavedSettings] = useState<PawnSettings | null>(null);
  const [form, setForm] = useState<ReturnType<typeof toForm> | null>(null);
  const [showTerms, setShowTerms] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api<PawnSettings>("/api/v1/pawns/settings").then((settings) => {
      if (active) {
        setSavedSettings(settings);
        setForm(toForm(settings));
      }
    }).catch((failure: Error) => {
      if (active) setError(failure.message);
    });
    return () => { active = false; };
  }, [attempt]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || !savedSettings || saving) return;
    const { enabled, earlyRate, monthlyRate, earlyDays, termDays, limit, termsNote } = form;
    const settings = pawnSettingsSchema.safeParse(enabled ? {
      enabled, earlyRateBps: Math.round(Number(earlyRate) * 100), monthlyRateBps: Math.round(Number(monthlyRate) * 100),
      earlyDays: Number(earlyDays), termDays: termDays === null ? null : Number(termDays),
      advanceLimitBps: limit === null ? null : Math.round(Number(limit) * 100), termsNote,
    } : { ...savedSettings, enabled: false });
    if (!settings.success) {
      setError(settings.error.issues[0]?.message ?? "Invalid pawn settings");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const saved = await api<PawnSettings>("/api/v1/pawns/settings", { method: "PUT", body: settings.data });
      setSavedSettings(saved);
      setForm(toForm(saved));
      await refreshAuth();
      push("Saved");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save pawn settings");
    } finally {
      setSaving(false);
    }
  }

  return <Card>
    <CardTitle icon={HandCoins} title="Pawn settings">
      {form?.enabled && <button type="button" aria-expanded={showTerms} disabled={saving}
        className="rounded-md px-2 py-1 text-sm font-medium text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-950"
        onClick={() => setShowTerms((shown) => !shown)}>
        {showTerms ? "Hide details" : "Details"}
      </button>}
    </CardTitle>
    {error && <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
    {!form && error && <Button className="mt-3" variant="secondary" onClick={() => { setError(""); setAttempt(attempt + 1); }}>Try again</Button>}
    {form && <form className="mt-3 space-y-3" onSubmit={save}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Enable pawn items</span>
        <Switch on={form.enabled} disabled={saving} label="Enable pawn items" onChange={(enabled) => {
          setError("");
          setShowTerms(enabled);
          setForm({ ...form, enabled });
        }} />
      </div>
      {form.enabled && showTerms && <>
        <p className="text-sm text-gray-500 dark:text-zinc-400">Changes apply to new pawns. Existing vouchers keep their original terms.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Early interest (%)" type="number" step="0.01" min="0" max="100" required value={form.earlyRate} onChange={(e) => setForm({ ...form, earlyRate: e.target.value })} />
          <Input label="Monthly interest (%)" type="number" step="0.01" min="0" max="100" required value={form.monthlyRate} onChange={(e) => setForm({ ...form, monthlyRate: e.target.value })} />
          <Input label="Early redemption days" type="number" min="0" max="365" required value={form.earlyDays} onChange={(e) => setForm({ ...form, earlyDays: e.target.value })} />
          <Select label="Pawn term" value={form.termDays === null ? "calendar" : "fixed"} onChange={(e) => setForm({ ...form, termDays: e.target.value === "calendar" ? null : "30" })}>
            <option value="calendar">One calendar month</option><option value="fixed">Fixed number of days</option>
          </Select>
          {form.termDays !== null && <Input label="Pawn term days" type="number" min="1" max="365" required value={form.termDays} onChange={(e) => setForm({ ...form, termDays: e.target.value })} />}
          <Select label="Advance limit" value={form.limit === null ? "default" : "custom"} onChange={(e) => setForm({ ...form, limit: e.target.value === "default" ? null : "60" })}>
            <option value="default">Two-thirds of market value</option><option value="custom">Custom percentage</option>
          </Select>
          {form.limit !== null && <Input label="Maximum advance (%)" type="number" min="0.01" max="100" step="0.01" required value={form.limit} onChange={(e) => setForm({ ...form, limit: e.target.value })} />}
        </div>
        <label className="block text-sm font-medium">
          <span>Additional voucher terms</span>
          <textarea maxLength={1000} rows={3} value={form.termsNote} onChange={(e) => setForm({ ...form, termsNote: e.target.value })} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 dark:border-night-700 dark:bg-night-850" />
        </label>
      </>}
      {((form.enabled && showTerms) || form.enabled !== savedSettings?.enabled) && <Button type="submit" disabled={saving}>Save pawn settings</Button>}
    </form>}
  </Card>;
}
