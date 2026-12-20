import { runDueDailyReports } from "./telegramReports";
import { runDueGsheetBackups } from "./gsheetBackup";
import { runDueVpnChecks } from "./vpnShop";
import { runDueProReminders } from "./proReminders";

const TICK_MS = 60_000;
const KEY = Symbol.for("mahar.reportScheduler");

/** Checks once a minute for daily Telegram reports and Google Sheet syncs that are due.
 *  Started once per server process from instrumentation.ts; the guard keeps a second start (hot reload) from
 *  doubling it. The app runs as a single process, so each report is sent by one ticker. */
export function startReportScheduler() {
  const g = globalThis as unknown as Record<symbol, boolean>;
  if (g[KEY]) return;
  g[KEY] = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      // Each job on its own: one failing (say a Telegram outage) must not stop the
      // others from running on this tick.
      const jobs: [string, () => Promise<unknown>][] = [
        ["telegram reports", runDueDailyReports],
        ["gsheet backups", runDueGsheetBackups],
        ["vpn checks", runDueVpnChecks],
        ["pro reminders", runDueProReminders],
      ];
      for (const [name, job] of jobs) {
        try {
          await job();
        } catch (e) {
          console.error(`[report scheduler] ${name}`, e);
        }
      }
    } finally {
      running = false;
    }
  };
  setInterval(tick, TICK_MS).unref();
  setTimeout(tick, 15_000).unref();
}
