import { describe, expect, it } from 'vitest';
import {
  buildSalesInvoicePosting,
  buildSalesReturnPosting,
  buildStockAdjustmentPosting,
  buildOpeningStockPosting,
  buildVendorBillPosting,
  buildCashPurchasePosting,
  buildPurchaseReturnPosting,
  buildGrnPosting,
  formatVatPercent,
  sumSides,
} from '../src/engine/document-posting';

describe('sales invoice posting', () => {
  it('posts AR + revenue for service lines', () => {
    const result = buildSalesInvoicePosting({
      lines: [{ description: 'Consulting', quantity: 2, unitPrice: 150, unitCost: 0, productType: 'service' }],
    });
    expect(result.netTotal).toBe(300);
    expect(result.grandTotal).toBe(300);
    expect(result.vatTotal).toBe(0);
    expect(result.cogsTotal).toBe(0);
    expect(sumSides(result.lines)).toEqual({ debit: 300, credit: 300 });
    expect(result.lines.some((l) => l.accountCode === '1300' && l.side === 'debit')).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '4000' && l.side === 'credit')).toBe(true);
  });

  it('posts tax invoice with 18% output VAT', () => {
    const result = buildSalesInvoicePosting({
      lines: [{ description: 'Goods', quantity: 1, unitPrice: 1000, unitCost: 0, productType: 'service' }],
      vatRatePercent: 18,
    });
    expect(result.netTotal).toBe(1000);
    expect(result.vatTotal).toBe(180);
    expect(result.grandTotal).toBe(1180);
    expect(result.lines.some((l) => l.accountCode === '1300' && l.amount === 1180)).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '4000' && l.amount === 1000)).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '2200' && l.side === 'credit' && l.amount === 180)).toBe(true);
    expect(result.lines.find((l) => l.accountCode === '2200')?.memo).toBe('Output VAT 18%');
    expect(sumSides(result.lines)).toEqual({ debit: 1180, credit: 1180 });
  });

  it('formats float VAT percentages in memos without changing money', () => {
    expect(formatVatPercent(18.000000000000004)).toBe('18');
    expect(formatVatPercent(12.5)).toBe('12.5');
    expect(formatVatPercent(0)).toBe('0');
    const noisy = buildSalesInvoicePosting({
      lines: [{ description: 'Service', quantity: 1, unitPrice: 120, unitCost: 0, productType: 'service' }],
      vatRatePercent: 18.000000000000004,
    });
    expect(noisy.vatTotal).toBe(21.6);
    expect(noisy.grandTotal).toBe(141.6);
    expect(noisy.lines.find((l) => l.accountCode === '2200')?.memo).toBe('Output VAT 18%');
    const ret = buildSalesReturnPosting({
      lines: [{ description: 'Service', quantity: 1, unitPrice: 120, unitCost: 0, productType: 'service' }],
      vatRatePercent: 18.000000000000004,
    });
    expect(ret.vatTotal).toBe(21.6);
    expect(ret.lines.find((l) => l.accountCode === '2200')?.memo).toBe('Output VAT reverse 18%');
  });

  it('posts mixed-product tax invoice VAT on net and COGS on physical only', () => {
    const result = buildSalesInvoicePosting({
      lines: [
        { description: 'Service', quantity: 1, unitPrice: 100, unitCost: 0, productType: 'service' },
        { description: 'Widget', quantity: 1, unitPrice: 200, unitCost: 80, productType: 'physical' },
      ],
      vatRatePercent: 18,
    });
    expect(result.netTotal).toBe(300);
    expect(result.vatTotal).toBe(54);
    expect(result.grandTotal).toBe(354);
    expect(result.cogsTotal).toBe(80);
    expect(result.lines.some((l) => l.accountCode === '1300' && l.amount === 354)).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '2200' && l.side === 'credit' && l.amount === 54)).toBe(true);
    expect(sumSides(result.lines)).toEqual({ debit: 434, credit: 434 });
  });

  it('commercial invoice at 0% VAT stays net with no 2200', () => {
    const result = buildSalesInvoicePosting({
      lines: [{ description: 'Goods', quantity: 1, unitPrice: 1000, unitCost: 0, productType: 'service' }],
      vatRatePercent: 0,
    });
    expect(result.vatTotal).toBe(0);
    expect(result.grandTotal).toBe(1000);
    expect(result.lines.some((l) => l.accountCode === '2200')).toBe(false);
    expect(sumSides(result.lines)).toEqual({ debit: 1000, credit: 1000 });
  });

  it('posts COGS and inventory for physical (and legacy stocked) lines', () => {
    const result = buildSalesInvoicePosting({
      lines: [{ description: 'Widget', quantity: 2, unitPrice: 150, unitCost: 100, productType: 'physical' }],
    });
    expect(result.netTotal).toBe(300);
    expect(result.grandTotal).toBe(300);
    expect(result.cogsTotal).toBe(200);
    expect(sumSides(result.lines)).toEqual({ debit: 500, credit: 500 });
    expect(result.lines.some((l) => l.accountCode === '5000' && l.side === 'debit' && l.amount === 200)).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '5100' && l.side === 'credit' && l.amount === 200)).toBe(true);

    const legacy = buildSalesInvoicePosting({
      lines: [{ description: 'Legacy', quantity: 1, unitPrice: 10, unitCost: 4, productType: 'stocked' }],
    });
    expect(legacy.cogsTotal).toBe(4);
  });

  it('does not post COGS for digital, service, or rental lines', () => {
    for (const productType of ['digital', 'service', 'rental'] as const) {
      const result = buildSalesInvoicePosting({
        lines: [{ description: 'Item', quantity: 2, unitPrice: 150, unitCost: 100, productType }],
      });
      expect(result.cogsTotal).toBe(0);
      expect(result.lines.some((l) => l.accountCode === '5100')).toBe(false);
      expect(sumSides(result.lines)).toEqual({ debit: 300, credit: 300 });
    }
  });

  it('POS cash sale debits cash not AR', () => {
    const result = buildSalesInvoicePosting({
      lines: [{ description: 'Widget', quantity: 1, unitPrice: 150, unitCost: 100, productType: 'physical' }],
      settledCashAccountCode: '1000',
    });
    expect(result.lines.some((l) => l.accountCode === '1000' && l.side === 'debit')).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '1300')).toBe(false);
  });

  it('applies header discount to net revenue', () => {
    const result = buildSalesInvoicePosting({
      lines: [{ description: 'A', quantity: 1, unitPrice: 100, unitCost: 0, productType: 'service' }],
      headerDiscount: 10,
    });
    expect(result.netTotal).toBe(90);
  });

  it('splits revenue across product revenue accounts and uses product COGS/inventory codes', () => {
    const result = buildSalesInvoicePosting({
      lines: [
        {
          description: 'Consulting',
          quantity: 1,
          unitPrice: 200,
          unitCost: 0,
          productType: 'service',
          revenueAccountCode: '4010',
        },
        {
          description: 'Widget',
          quantity: 1,
          unitPrice: 100,
          unitCost: 40,
          productType: 'physical',
          revenueAccountCode: '4020',
          cogsAccountCode: '5010',
          inventoryAccountCode: '5110',
        },
      ],
    });
    expect(result.netTotal).toBe(300);
    expect(result.cogsTotal).toBe(40);
    expect(result.lines.some((l) => l.accountCode === '4010' && l.side === 'credit' && l.amount === 200)).toBe(
      true,
    );
    expect(result.lines.some((l) => l.accountCode === '4020' && l.side === 'credit' && l.amount === 100)).toBe(
      true,
    );
    expect(result.lines.some((l) => l.accountCode === '5010' && l.side === 'debit' && l.amount === 40)).toBe(
      true,
    );
    expect(result.lines.some((l) => l.accountCode === '5110' && l.side === 'credit' && l.amount === 40)).toBe(
      true,
    );
    expect(sumSides(result.lines)).toEqual({ debit: 340, credit: 340 });
  });
});

describe('sales return posting', () => {
  it('uses sales returns account and reverses COGS', () => {
    const result = buildSalesReturnPosting({
      lines: [{ description: 'Widget', quantity: 1, unitPrice: 150, unitCost: 100, productType: 'physical' }],
    });
    expect(result.netTotal).toBe(150);
    expect(result.vatTotal).toBe(0);
    expect(result.lines.some((l) => l.accountCode === '4100' && l.side === 'debit')).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '1300' && l.side === 'credit')).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '5100' && l.side === 'debit' && l.amount === 100)).toBe(true);
    expect(sumSides(result.lines)).toEqual({ debit: 250, credit: 250 });
  });

  it('reverses output VAT on tax sales return', () => {
    const result = buildSalesReturnPosting({
      lines: [{ description: 'Goods', quantity: 1, unitPrice: 1000, unitCost: 0, productType: 'service' }],
      vatRatePercent: 18,
    });
    expect(result.netTotal).toBe(1000);
    expect(result.vatTotal).toBe(180);
    expect(result.grandTotal).toBe(1180);
    expect(result.lines.some((l) => l.accountCode === '4100' && l.amount === 1000)).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '2200' && l.side === 'debit' && l.amount === 180)).toBe(
      true,
    );
    expect(result.lines.some((l) => l.accountCode === '1300' && l.side === 'credit' && l.amount === 1180)).toBe(
      true,
    );
    expect(sumSides(result.lines)).toEqual({ debit: 1180, credit: 1180 });
  });

  it('restores header discount and VAT on a full credit (BUG-0035)', () => {
    const result = buildSalesReturnPosting({
      lines: [
        {
          description: 'Service A',
          quantity: 1,
          unitPrice: 200,
          unitCost: 0,
          productType: 'service',
          discountAmount: 10,
        },
        {
          description: 'Digital B',
          quantity: 1,
          unitPrice: 200,
          unitCost: 0,
          productType: 'digital',
          discountAmount: 10,
        },
      ],
      headerDiscount: 30,
      vatRatePercent: 18,
    });
    expect(result.netTotal).toBe(350);
    expect(result.vatTotal).toBe(63);
    expect(result.grandTotal).toBe(413);
    expect(result.lines.some((l) => l.accountCode === '4100' && l.amount === 350)).toBe(true);
    expect(result.lines.some((l) => l.accountCode === '2200' && l.side === 'debit' && l.amount === 63)).toBe(
      true,
    );
    expect(sumSides(result.lines)).toEqual({ debit: 413, credit: 413 });
  });
});

describe('vendor bill + purchase return + stock adjustment', () => {
  it('posts AP bill', () => {
    const lines = buildVendorBillPosting({ total: 500, expenseAccountCode: '6800' });
    expect(sumSides(lines)).toEqual({ debit: 500, credit: 500 });
  });

  it('posts inventory import purchase to 5100/2100', () => {
    const lines = buildVendorBillPosting({
      total: 1000,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      memo: 'Import',
    });
    expect(lines.some((l) => l.accountCode === '5100' && l.side === 'debit')).toBe(true);
    expect(lines.some((l) => l.accountCode === '2100' && l.side === 'credit')).toBe(true);
  });

  it('posts import with landed cost into inventory and AP', () => {
    const lines = buildVendorBillPosting({
      total: 1000,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      landedExtra: 150,
    });
    expect(lines.find((l) => l.accountCode === '5100')?.amount).toBe(1150);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(1150);
    expect(sumSides(lines)).toEqual({ debit: 1150, credit: 1150 });
  });

  it('posts AP bill with input VAT 18%', () => {
    const lines = buildVendorBillPosting({
      total: 1000,
      expenseAccountCode: '6800',
      vatRatePercent: 18,
    });
    expect(lines.find((l) => l.accountCode === '6800')?.amount).toBe(1000);
    expect(lines.find((l) => l.accountCode === '2300')?.amount).toBe(180);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(1180);
    expect(sumSides(lines)).toEqual({ debit: 1180, credit: 1180 });
  });

  it('PO→GRN→bill 10×60 claimed input VAT: inventory 600, input 108, AP 708 (GRNI off)', () => {
    const lines = buildVendorBillPosting({
      total: 600,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      vatRatePercent: 18,
    });
    expect(lines.find((l) => l.accountCode === '5100' && l.side === 'debit')?.amount).toBe(600);
    expect(lines.find((l) => l.accountCode === '2300' && l.side === 'debit')?.amount).toBe(108);
    expect(lines.find((l) => l.accountCode === '2100' && l.side === 'credit')?.amount).toBe(708);
    expect(lines.some((l) => l.accountCode === '2150')).toBe(false);
    expect(sumSides(lines)).toEqual({ debit: 708, credit: 708 });
  });

  it('explicit no-input bill of 10×60 stays AP 600 with no 2300', () => {
    const lines = buildVendorBillPosting({
      total: 600,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      vatRatePercent: 0,
    });
    expect(lines.find((l) => l.accountCode === '5100')?.amount).toBe(600);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(600);
    expect(lines.some((l) => l.accountCode === '2300')).toBe(false);
    expect(sumSides(lines)).toEqual({ debit: 600, credit: 600 });
  });

  it('GRNI-on claimed bill clears 2150 once and still posts input VAT 108', () => {
    const lines = buildVendorBillPosting({
      total: 600,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      vatRatePercent: 18,
      grniClearAmount: 600,
    });
    expect(lines.find((l) => l.accountCode === '2150' && l.side === 'debit')?.amount).toBe(600);
    expect(lines.some((l) => l.accountCode === '5100')).toBe(false);
    expect(lines.find((l) => l.accountCode === '2300')?.amount).toBe(108);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(708);
    expect(sumSides(lines)).toEqual({ debit: 708, credit: 708 });
  });

  it('posts cash purchase to inventory/bank without AP', () => {
    const lines = buildCashPurchasePosting({
      total: 300,
      expenseAccountCode: '6800',
      paymentAccountCode: '1000',
      isInventoryPurchase: true,
    });
    expect(lines.some((l) => l.accountCode === '5100' && l.side === 'debit')).toBe(true);
    expect(lines.some((l) => l.accountCode === '1000' && l.side === 'credit')).toBe(true);
    expect(lines.some((l) => l.accountCode === '2100')).toBe(false);
    expect(sumSides(lines)).toEqual({ debit: 300, credit: 300 });
  });

  it('posts cash purchase with landed cost into inventory and bank', () => {
    const lines = buildCashPurchasePosting({
      total: 1000,
      expenseAccountCode: '6800',
      paymentAccountCode: '1100',
      isInventoryPurchase: true,
      landedExtra: 50,
    });
    expect(lines.find((l) => l.accountCode === '5100')?.amount).toBe(1050);
    expect(lines.find((l) => l.accountCode === '1100')?.amount).toBe(1050);
    expect(sumSides(lines)).toEqual({ debit: 1050, credit: 1050 });
  });

  it('splits mixed purchase lines inventory vs expense', () => {
    const lines = buildVendorBillPosting({
      total: 800,
      expenseAccountCode: '6800',
      lineBuckets: [
        { amount: 500, isInventory: true },
        { amount: 300, isInventory: false, expenseAccountCode: '6100' },
      ],
    });
    expect(lines.find((l) => l.accountCode === '5100')?.amount).toBe(500);
    expect(lines.find((l) => l.accountCode === '6100')?.amount).toBe(300);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(800);
    expect(sumSides(lines)).toEqual({ debit: 800, credit: 800 });
  });

  it('posts GRN with GRNI liability', () => {
    const lines = buildGrnPosting({ inventoryAmount: 750, memo: 'GRN-1' });
    expect(lines.find((l) => l.accountCode === '5100' && l.side === 'debit')?.amount).toBe(750);
    expect(lines.find((l) => l.accountCode === '2150' && l.side === 'credit')?.amount).toBe(750);
    expect(sumSides(lines)).toEqual({ debit: 750, credit: 750 });
  });

  it('clears GRNI on bill instead of re-debiting inventory', () => {
    const lines = buildVendorBillPosting({
      total: 1000,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      grniClearAmount: 1000,
    });
    expect(lines.find((l) => l.accountCode === '2150' && l.side === 'debit')?.amount).toBe(1000);
    expect(lines.some((l) => l.accountCode === '5100')).toBe(false);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(1000);
    expect(sumSides(lines)).toEqual({ debit: 1000, credit: 1000 });
  });

  it('partial GRNI clear leaves residual inventory debit', () => {
    const lines = buildVendorBillPosting({
      total: 1000,
      expenseAccountCode: '6800',
      isInventoryPurchase: true,
      grniClearAmount: 400,
    });
    expect(lines.find((l) => l.accountCode === '2150')?.amount).toBe(400);
    expect(lines.find((l) => l.accountCode === '5100')?.amount).toBe(600);
    expect(sumSides(lines)).toEqual({ debit: 1000, credit: 1000 });
  });

  it('posts purchase return reversing AP and inventory', () => {
    const lines = buildPurchaseReturnPosting({
      total: 200,
      isInventoryPurchase: true,
    });
    expect(lines.some((l) => l.accountCode === '2100' && l.side === 'debit')).toBe(true);
    expect(lines.some((l) => l.accountCode === '5100' && l.side === 'credit')).toBe(true);
    expect(sumSides(lines)).toEqual({ debit: 200, credit: 200 });
  });

  it('M17-RET1: 1 unit at 60 is Dr AP 60 Cr Inventory 60', () => {
    const lines = buildPurchaseReturnPosting({
      total: 60,
      isInventoryPurchase: true,
    });
    expect(lines.find((l) => l.accountCode === '2100' && l.side === 'debit')?.amount).toBe(60);
    expect(lines.find((l) => l.accountCode === '5100' && l.side === 'credit')?.amount).toBe(60);
    expect(sumSides(lines)).toEqual({ debit: 60, credit: 60 });
  });

  it('posts cash purchase return to bank not AP', () => {
    const lines = buildPurchaseReturnPosting({
      total: 200,
      isInventoryPurchase: true,
      refundCashAccountCode: '1000',
    });
    expect(lines.some((l) => l.accountCode === '1000' && l.side === 'debit')).toBe(true);
    expect(lines.some((l) => l.accountCode === '2100')).toBe(false);
    expect(lines.some((l) => l.accountCode === '5100' && l.side === 'credit')).toBe(true);
    expect(sumSides(lines)).toEqual({ debit: 200, credit: 200 });
  });

  it('posts purchase return with input VAT reverse', () => {
    const lines = buildPurchaseReturnPosting({
      total: 100,
      isInventoryPurchase: true,
      vatRatePercent: 18,
    });
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(118);
    expect(lines.find((l) => l.accountCode === '2300')?.side).toBe('credit');
    expect(sumSides(lines)).toEqual({ debit: 118, credit: 118 });
  });

  it('linked return of 2×60 at stored 18% reverses inventory 120 / input 21.60 / AP 141.60', () => {
    const lines = buildPurchaseReturnPosting({
      total: 120,
      isInventoryPurchase: true,
      vatRatePercent: 18,
    });
    expect(lines.find((l) => l.accountCode === '5100' && l.side === 'credit')?.amount).toBe(120);
    expect(lines.find((l) => l.accountCode === '2300' && l.side === 'credit')?.amount).toBe(21.6);
    expect(lines.find((l) => l.accountCode === '2100' && l.side === 'debit')?.amount).toBe(141.6);
    expect(sumSides(lines)).toEqual({ debit: 141.6, credit: 141.6 });
  });

  it('return after settings 15% still uses stored 18%', () => {
    const lines = buildPurchaseReturnPosting({
      total: 120,
      isInventoryPurchase: true,
      vatRatePercent: 18,
    });
    expect(lines.find((l) => l.accountCode === '2300')?.amount).toBe(21.6);
    expect(lines.find((l) => l.accountCode === '2100')?.amount).toBe(141.6);
  });

  it('posts inventory decrease adjustment', () => {
    const lines = buildStockAdjustmentPosting({ quantityDelta: -2, unitCost: 50 });
    expect(lines.find((l) => l.accountCode === '5100')?.side).toBe('credit');
    expect(sumSides(lines)).toEqual({ debit: 100, credit: 100 });
  });

  it('posts cost of sales at the exact cost of the lots sold when it is given', () => {
    const built = buildSalesInvoicePosting({
      lines: [{ description: 'Lamp', quantity: 3, unitPrice: 400, unitCost: 256.67, totalCost: 770, productType: 'physical' }],
    });
    expect(built.cogsTotal).toBe(770);
    expect(built.lines.filter((l) => l.amount === 770).map((l) => `${l.side} ${l.accountCode}`)).toEqual(['debit 5000', 'credit 5100']);
  });

  it('posts a write-off at the exact cost of the lots used when it is given', () => {
    const lines = buildStockAdjustmentPosting({ quantityDelta: -3, unitCost: 256.67, totalCost: 770 });
    expect(sumSides(lines)).toEqual({ debit: 770, credit: 770 });
  });

  it('posts opening stock to inventory and equity', () => {
    const lines = buildOpeningStockPosting({ quantity: 10, unitCost: 50 });
    expect(lines.find((l) => l.accountCode === '5100' && l.side === 'debit')?.amount).toBe(500);
    expect(lines.find((l) => l.accountCode === '3000' && l.side === 'credit')?.amount).toBe(500);
    expect(sumSides(lines)).toEqual({ debit: 500, credit: 500 });
  });
});

/**
 * A delivery fee charged on a sales invoice (a website order's courier fee, stored as the document's freight). The
 * customer owes it, so the receivable carries it, and it is income of its own outside VAT (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md
 * section 5.5). Before R2c the document total held the fee but the entry did not (CG-A05, CG-A01, CG-A08).
 */
describe('buildSalesInvoicePosting with a delivery charge', () => {
  const tea = { description: 'Ceylon Tea 200g', quantity: 2, unitPrice: 590, unitCost: 300, productType: 'physical' as const };

  it('debits the receivable with goods, VAT and the fee, and credits the fee to delivery charges', () => {
    const built = buildSalesInvoicePosting({ lines: [tea], vatRatePercent: 18, deliveryCharge: 350, memo: 'INV-1' });
    expect(built.grandTotal).toBe(1742.4);
    expect(built.netTotal).toBe(1180);
    expect(built.vatTotal).toBe(212.4);
    expect(built.lines.map((l) => [l.accountCode, l.side, l.amount])).toEqual([
      ['1300', 'debit', 1742.4],
      ['4000', 'credit', 1180],
      ['2200', 'credit', 212.4],
      ['4050', 'credit', 350],
      ['5000', 'debit', 600],
      ['5100', 'credit', 600],
    ]);
    expect(sumSides(built.lines).debit).toBe(sumSides(built.lines).credit);
  });

  it('puts no VAT on the fee and takes it into a cash sale too', () => {
    const built = buildSalesInvoicePosting({ lines: [tea], vatRatePercent: 18, deliveryCharge: 350, settledCashAccountCode: '1000' });
    expect(built.vatTotal).toBe(212.4);
    expect(built.lines.find((l) => l.side === 'debit' && l.accountCode === '1000')?.amount).toBe(1742.4);
  });

  it('posts exactly as before without a fee', () => {
    const a = buildSalesInvoicePosting({ lines: [tea], vatRatePercent: 18 });
    const b = buildSalesInvoicePosting({ lines: [tea], vatRatePercent: 18, deliveryCharge: 0 });
    expect(b).toEqual(a);
    expect(a.lines.some((l) => l.accountCode === '4050')).toBe(false);
  });

  it('refuses a negative or part-cent fee', () => {
    expect(() => buildSalesInvoicePosting({ lines: [tea], deliveryCharge: -1 })).toThrow(/delivery charge/i);
    expect(() => buildSalesInvoicePosting({ lines: [tea], deliveryCharge: 1.005 })).toThrow(/delivery charge/i);
  });
});
