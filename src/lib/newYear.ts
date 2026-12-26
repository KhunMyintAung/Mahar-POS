/** Temporary New Year theme. Set to false to remove it everywhere. */
export const NEW_YEAR_THEME_ENABLED = true;

/** On from 26 Dec, auto-off after 2 Jan. */
export function isNewYearSeason(now = new Date()): boolean {
  if (!NEW_YEAR_THEME_ENABLED) return false;
  const month = now.getMonth();
  const date = now.getDate();
  return (month === 11 && date >= 26) || (month === 0 && date <= 2);
}
