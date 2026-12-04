/** Whether a saved repair intake prints its slip, and what the status badge can honestly say.
 *
 *  The website cannot ask a printer if it is plugged in. The badge reports the path this
 *  device will use, and the last test print when there has been one.
 */

import type { RepairVoucherData } from "@/components/RepairVoucher";

const KEY = "mahar.repairAutoPrint";

export function parseRepairAutoPrint(value: string | null | undefined): boolean {
  return value === "1";
}

/** Off unless this device has turned it on. A shop that never sets it keeps today's behaviour:
 *  the voucher opens, and someone presses Print. */
export function repairAutoPrint(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return parseRepairAutoPrint(window.localStorage.getItem(KEY));
  } catch {
    return false;
  }
}

export function setRepairAutoPrint(on: boolean) {
  try {
    window.localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // A private window cannot keep it; intake then does not print on its own.
  }
}

/** After intake is saved: print only when the switch is on. */
export function intakePrintPlan(autoPrint: boolean): "print" | "skip" {
  return autoPrint ? "print" : "skip";
}

export type PrinterPath = "browser" | "cloud" | "print-app";
export type PrintProbe = "ok" | "failed" | null;

export interface PrinterLink {
  state: "connected" | "disconnected";
  detail: string;
}

/** The badge. `lastTest` wins, because that is the only time this page actually tried to print. */
export function printerLinkStatus(input: { path: PrinterPath; online: boolean; lastTest: PrintProbe }): PrinterLink {
  if (input.lastTest === "failed") {
    return {
      state: "disconnected",
      detail: "The last test print did not open. Allow pop-ups, or check the print app.",
    };
  }
  if (input.lastTest === "ok") {
    return {
      state: "connected",
      detail: "The last test print was handed to this device's print path. The site still cannot see the printer itself.",
    };
  }
  if (input.path === "cloud") {
    return input.online
      ? {
          state: "connected",
          detail: "This phone is online, so a slip can be sent to the counter printer. The site cannot see whether that printer is on.",
        }
      : {
          state: "disconnected",
          detail: "This phone is offline, so a slip cannot be sent to the counter printer.",
        };
  }
  if (input.path === "print-app") {
    return {
      state: "disconnected",
      detail: "This website cannot see a Bluetooth printer. Test print checks the RawBT or share path.",
    };
  }
  return {
    state: "connected",
    detail: "This computer uses its print window. The site cannot see whether a printer is plugged in.",
  };
}

/** The slip the Repair print card sends. It is a normal intake voucher, so it takes the same path as a real one. */
export function repairTestSlip(shop: { name: string; phone?: string; address?: string; currency?: string; cashier?: string }): RepairVoucherData {
  return {
    jobNo: "TEST-REPAIR",
    at: new Date().toISOString(),
    shopName: shop.name || "Mahar Mini POS",
    shopPhone: shop.phone,
    shopAddress: shop.address,
    customerName: "Test customer",
    deviceBrand: "Test",
    deviceModel: "Phone",
    problem: "Test print",
    status: "RECEIVED",
    estimatedCost: 0,
    finalCost: 0,
    paidAmount: 0,
    currency: shop.currency,
    receivedByName: shop.cashier,
  };
}
