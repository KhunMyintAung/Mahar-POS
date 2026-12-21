/** Temporary Christmas theme. Set to false (or wait for 27 Dec) to remove it everywhere. */
export const CHRISTMAS_THEME_ENABLED = true;

/** On from 1 Dec, auto-off after 26 Dec. */
export function isChristmasSeason(now = new Date()): boolean {
  return CHRISTMAS_THEME_ENABLED && now.getMonth() === 11 && now.getDate() <= 26;
}
