import { isLiquidTenderCode } from '@bookone/accounting';

export function assertEligiblePaymentTender(account: { code: string; type: string; isActive: string }) {
  if (account.type !== 'asset' || account.isActive !== '1' || !isLiquidTenderCode(account.code)) {
    throw new Error('Payment must use an active cash, bank, or card account.');
  }
}
