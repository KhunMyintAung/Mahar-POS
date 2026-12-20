"use client";

import { HardDrive } from "lucide-react";
import { Card, CardTitle, DetailsToggle, Switch } from "@/components/ui";
import { useInstalledApp } from "@/lib/installedApp";
import { setDeviceShopAllowed, useDeviceShopAllowed } from "@/lib/deviceShopAllowed";

/** Settings → Account (owner): offer "This device only" on this device's sign-in page. Off
 *  on every device until turned on here, and only in the installed app. */
export function DeviceShopAllowCard() {
  const installed = useInstalledApp();
  const allowed = useDeviceShopAllowed();
  return (
    <Card>
      <CardTitle icon={HardDrive} title="This device only (no internet)" />
      {installed ? (
        <div className="mt-2 flex min-h-10 items-center justify-between gap-4 rounded-lg border border-gray-200 px-3 py-1.5 dark:border-night-700">
          <span className="text-sm font-medium">{"Allow on this device"}</span>
          <Switch on={allowed} label="Allow on this device" onChange={setDeviceShopAllowed} />
        </div>
      ) : (
        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{"Only in the installed app (phone or computer app, or the Android app). Open the app, then turn it on here."}</p>
      )}
      <DetailsToggle className="mt-1">
        <p>{"Shows \"No internet at the shop?\" on this device's sign-in page, to keep a shop on this device with no account. Other devices do not show it."}</p>
      </DetailsToggle>
    </Card>
  );
}
