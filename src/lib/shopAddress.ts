/** The shop address as a slip prints it: Settings → Business profile address,
 *  with the city after it when the address does not already name the city.
 *  A shop that filled in only the city still gets that city on the slip. */
export function shopAddressLine(
  business?: { address?: string | null; city?: string | null } | null,
): string | undefined {
  const address = business?.address?.trim() ?? "";
  const city = business?.city?.trim() ?? "";
  if (!address) return city || undefined;
  if (!city || address.toLowerCase().includes(city.toLowerCase())) return address;
  return `${address}, ${city}`;
}
