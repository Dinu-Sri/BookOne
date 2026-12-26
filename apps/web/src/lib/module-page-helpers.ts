import { redirect } from 'next/navigation';
import { getTenantInfo } from '@/app/actions/workspace';
import { listProducts } from '@/app/actions/inventory';
import { listActiveDiscounts } from '@/app/actions/commercial-docs';
import { getDocumentFormOptions } from '@/app/actions/documents';
import { listPartyOptions } from '@/app/actions/parties';
import { getSalesSettings } from '@/app/actions/sales-settings';
import { foreignCurrencyFormInfo } from '@/app/actions/foreign-currency';
import { getPurchaseSettings } from '@/app/actions/purchase-settings';
import { getCompanySettingsData } from '@/app/actions/company-settings';
import { getInputVatFormInfo, type InputVatFormInfo } from '@/app/actions/input-vat';
import { currentDimensionScope } from '@/lib/dimension-scope';
import { inDimensionScope } from '@bookone/auth';

export async function requireTenant() {
  try {
    return await getTenantInfo();
  } catch {
    redirect('/login');
  }
}

export async function loadSalesFormData(partyRole: 'customer' | 'vendor' = 'customer') {
  const [products, discounts, options, partyOptions, salesSettings, purchaseSettings, company, fx, inputVat] =
    await Promise.all([
      listProducts().catch(() => []),
      listActiveDiscounts().catch(() => []),
      getDocumentFormOptions().catch(() => ({
        revenueAccounts: [],
        expenseAccounts: [],
        paymentAccounts: [],
      })),
      listPartyOptions(partyRole).catch(() => []),
      getSalesSettings().catch(() => ({
        vatRegistered: false,
        vatRatePercent: 18,
        exportVatRatePercent: 0,
        taxInvoiceDeptCode: '01',
        taxInvoiceSerialReset: 'never' as const,
        defaultSaleChannel: 'local' as const,
        defaultInvoiceKind: 'commercial' as const,
      })),
      getPurchaseSettings().catch(() => ({
        requireBillApproval: false,
        requireSupplierInvoiceNo: false,
        blockDuplicateBills: true,
        requireGrnBeforeBill: false,
        postGrniOnReceipt: false,
        defaultPaymentTerms: 'Net 30',
        defaultExpenseAccount: '6800',
      })),
      getCompanySettingsData().catch(() => null),
      foreignCurrencyFormInfo().catch(() => null),
      partyRole === 'vendor'
        ? getInputVatFormInfo().catch((): InputVatFormInfo => ({ enabled: false, ratio: null, ratioProblem: null }))
        : Promise.resolve<InputVatFormInfo>({ enabled: false, ratio: null, ratioProblem: null }),
    ]);
  const scope = await currentDimensionScope().catch(() => ({ locationIds: null, brandIds: null }));
  return {
    products: products.map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      sellPrice: p.sellPrice,
      unitCost: p.unitCost,
      barcode: p.barcode,
      imageUrl: p.imageUrl ?? null,
      taxStatus: p.taxStatus,
      productType: p.productType,
      earnOverMonths: p.earnOverMonths,
      kitComponents: p.kitComponents,
    })),
    discounts,
    fx,
    paymentAccounts: options.paymentAccounts,
    expenseAccounts: options.expenseAccounts,
    revenueAccounts: options.revenueAccounts,
    partyOptions,
    vatRegistered: salesSettings.vatRegistered,
    vatRatePercent: salesSettings.vatRatePercent,
    defaultSaleChannel: salesSettings.defaultSaleChannel,
    defaultInvoiceKind: salesSettings.defaultInvoiceKind,
    purchaseSettings,
    inputVat,
    brands: (company?.brands ?? [])
      .filter((b) => inDimensionScope(scope, { brandId: b.id }))
      .map((b) => ({
      id: b.id,
      name: b.name,
      code: b.code,
    })),
    locations: (company?.locations ?? [])
      // Rental fleet places and stocktake quarantine (damaged stock) are not sold from.
      .filter((l) => l.locationType !== 'on_rent' && l.locationType !== 'repair' && l.locationType !== 'wash' && l.locationType !== 'quarantine')
      .filter((l) => inDimensionScope(scope, { locationId: l.id, brandId: l.brandId }))
      .map((l) => ({
        id: l.id,
        name: l.name,
        code: l.code,
        brandId: l.brandId ?? null,
      })),
  };
}
