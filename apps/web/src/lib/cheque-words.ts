/** Status words for cheques (client-safe). Badge tones follow the UI rule book. */
export const CHEQUE_STATUS: Record<string, { word: string; tone: 'success' | 'warning' | 'info' | 'neutral' | 'danger' }> = {
  pending: { word: 'Waiting', tone: 'info' },
  deposited: { word: 'Deposited', tone: 'success' },
  dishonoured: { word: 'Returned', tone: 'danger' },
  cancelled: { word: 'Cancelled', tone: 'neutral' },
};
