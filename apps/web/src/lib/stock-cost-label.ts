/** Where a Stock Levels unit cost comes from, shown under the figure. */
export function unitCostSourceLabel(costingMethod: string): string {
  if (costingMethod === 'fifo') return 'FIFO lots';
  if (costingMethod === 'average') return 'average';
  return 'last purchase';
}
