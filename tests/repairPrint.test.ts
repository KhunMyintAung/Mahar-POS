import { describe, expect, it } from "vitest";
import { intakePrintPlan, parseRepairAutoPrint, printerLinkStatus, repairTestSlip } from "@/lib/repairPrint";

describe("repair auto print", () => {
  it("prints a saved intake only when the switch is on", () => {
    expect(parseRepairAutoPrint(null)).toBe(false);
    expect(parseRepairAutoPrint("0")).toBe(false);
    expect(parseRepairAutoPrint("1")).toBe(true);
    expect(intakePrintPlan(false)).toBe("skip");
    expect(intakePrintPlan(true)).toBe("print");
  });
});

describe("repair printer status", () => {
  it("shows Connected or Disconnected from the path this device can actually see", () => {
    expect(printerLinkStatus({ path: "browser", online: true, lastTest: null }).state).toBe("connected");
    expect(printerLinkStatus({ path: "cloud", online: true, lastTest: null }).state).toBe("connected");
    expect(printerLinkStatus({ path: "cloud", online: false, lastTest: null }).state).toBe("disconnected");
    expect(printerLinkStatus({ path: "print-app", online: true, lastTest: null }).state).toBe("disconnected");
    expect(printerLinkStatus({ path: "print-app", online: true, lastTest: "ok" }).state).toBe("connected");
    expect(printerLinkStatus({ path: "browser", online: true, lastTest: "failed" }).state).toBe("disconnected");
  });

  it("says what the badge is reporting, since the printer itself cannot be asked", () => {
    expect(printerLinkStatus({ path: "browser", online: true, lastTest: null }).detail).toMatch(/cannot see whether a printer is plugged in/);
    expect(printerLinkStatus({ path: "print-app", online: true, lastTest: null }).detail).toMatch(/cannot see a Bluetooth printer/);
    expect(printerLinkStatus({ path: "cloud", online: false, lastTest: null }).detail).toMatch(/offline/);
  });

  it("sends a normal intake slip from Test print", () => {
    const slip = repairTestSlip({ name: "Mahar", currency: "MMK", cashier: "Aye" });
    expect(slip.jobNo).toBe("TEST-REPAIR");
    expect(slip.status).toBe("RECEIVED");
    expect(slip.problem).toBe("Test print");
    expect(slip.shopName).toBe("Mahar");
    expect(slip.receivedByName).toBe("Aye");
  });
});
