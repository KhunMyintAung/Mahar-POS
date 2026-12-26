"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Wrench } from "lucide-react";
import { Card, CardTitle, DetailsToggle, Segmented, useToast } from "@/components/ui";
import { DEFAULT_REPAIR_FLOW, parseRepairFlow, REPAIR_FLOW_KEY, type RepairFlow } from "@/lib/repairFlow";

const PARTS: { v: RepairFlow["parts"]; title: string; body: string }[] = [
  { v: "stock", title: "Instock", body: "Buy parts into stock first (Purchases: Service). Cost counts when bought." },
  { v: "job", title: "Not instock", body: "Buy the part for each job. Type its price at Mark as paid; cost counts that day." },
];
const MONEY: { v: RepairFlow["money"]; title: string; body: string }[] = [
  { v: "job", title: "Taken on the job", body: "Deposit and payment go into a wallet as Service income." },
  { v: "record", title: "Record only", body: "No wallet entry. Enter the day's repair money as Daily Service Income." },
];

/** Settings → Repairs: how this shop gets its parts, which decides where their cost counts,
 *  and whether money is taken on the job or the job is a record only. Owner only (Settings). */
export function RepairFlowCard() {
  const [flow, setFlow] = useState<RepairFlow | null>(null);
  const [busy, setBusy] = useState(false);
  const { push } = useToast();
  useEffect(() => {
    api<{ settings: Record<string, unknown> }>(`/api/v1/settings?key=${REPAIR_FLOW_KEY}`)
      .then((d) => setFlow(parseRepairFlow(d.settings[REPAIR_FLOW_KEY] ?? DEFAULT_REPAIR_FLOW)))
      .catch((e) => push(e.message, "error"));
  }, [push]);
  async function save(next: RepairFlow) {
    if (!flow || busy || (next.parts === flow.parts && next.money === flow.money)) return;
    setBusy(true);
    try {
      await api("/api/v1/settings", { method: "PUT", body: { key: REPAIR_FLOW_KEY, value: next } });
      setFlow(next);
      push("Saved");
    } catch (e) {
      push(e instanceof Error ? e.message : "Failed", "error");
    } finally {
      setBusy(false);
    }
  }
  if (!flow) return null;
  return (
    <Card className="space-y-2.5">
      <CardTitle icon={Wrench} title="Repair parts" />
      <Segmented<RepairFlow["parts"]>
        ariaLabel="Repair parts"
        value={flow.parts}
        options={PARTS.map((o) => ({ value: o.v, label: o.title, disabled: busy }))}
        onChange={(parts) => void save({ ...flow, parts })}
      />
      <div>
        <div className="mb-1 text-[13px] font-semibold">{"Repair money"}</div>
        <Segmented<RepairFlow["money"]>
          ariaLabel="Repair money"
          value={flow.money}
          options={MONEY.map((o) => ({ value: o.v, label: o.title, disabled: busy }))}
          onChange={(money) => void save({ ...flow, money })}
        />
      </div>
      <DetailsToggle>
        {[...PARTS, ...MONEY].map((o) => (
          <p key={o.title}>
            <strong className="font-semibold text-gray-700 dark:text-zinc-200">{o.title}</strong>
            {" — "}
            {o.body}
          </p>
        ))}
      </DetailsToggle>
    </Card>
  );
}
