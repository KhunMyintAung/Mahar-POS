/** The line under a wallet name. "MMK-CASH · Cash · MMK" says the same thing three times. */
export function walletSubtitle(wallet: { code: string; type: string; currency: string; typeLabel: string }): string {
  const compact = wallet.code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const typeAndCurrency = `${wallet.currency}${wallet.type}`.toUpperCase();
  const redundant = compact === typeAndCurrency || compact === wallet.currency.toUpperCase() || compact === "";
  return redundant ? wallet.typeLabel : `${wallet.typeLabel} · ${wallet.code}`;
}
