/**
 * Accounts a purchase line may be posted to: expense accounts, plus the cost account of each fixed asset category
 * (marked "(fixed asset)") so the purchase can then be added to the Asset register.
 */
export function purchaseAccountOptions(
  chart: { code: string; name: string; type: string; isActive?: string | null }[],
  assetCostCodes: string[],
): { code: string; name: string }[] {
  const costs = new Set(assetCostCodes);
  return chart
    .filter((a) => a.type === 'expense' || (a.type === 'asset' && costs.has(a.code) && a.isActive !== '0'))
    .map((a) => ({ code: a.code, name: a.type === 'asset' ? `${a.name} (fixed asset)` : a.name }))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}
