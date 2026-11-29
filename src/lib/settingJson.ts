/** SystemSetting.value is JSON. A row that was typed in by hand (a payment note such as
 *  "KBZ Pay 09…") is not. Reading every row with a bare JSON.parse makes Settings fail
 *  for the whole shop, so a value that is not JSON is kept as text. */

export function parseSettingValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function settingsRecord(rows: { key: string; value: string }[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const row of rows) out[row.key] = parseSettingValue(row.value);
  return out;
}
