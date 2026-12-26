'use client';

import Link from 'next/link';
import { useOperationKey } from '@/lib/use-operation-key';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import {
  closePosShift,
  completePosReturn,
  completePosSale,
  getPosReceiptData,
  lookupPosSale,
  openPosShift,
  previewShiftZReport,
  type PosBootstrap,
  type PosProductLite,
  type PosTicket,
  type PosTicketSummary,
  type PosZReport,
} from '@/app/actions/pos-session';
import {
  connectThermalPrinter,
  getThermalStatus,
  isWebSerialSupported,
  openCashDrawer,
  printThermalReceipt,
  printThermalZReport,
  type ThermalStatus,
} from '@/lib/pos/thermal-bridge';
import {
  openCustomerDisplayWindow,
  publishPosDisplay,
} from '@/lib/pos/customer-display-channel';
import { createQuickProduct } from '@/app/actions/inventory';
import { getCustomerPoints, getDocumentPoints, previewReturnPoints } from '@/app/actions/loyalty';
import { posLinkedReturnPreview, posPrintEffects, posPrintModeLabel, exemptGoods, taxableNetOf, vatOn } from '@bookone/accounting';

import { askConfirm } from '@/components/ui/ask';
type CartLine = {
  key: string;
  productId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  sku?: string;
  maxQty?: number;
  /** Free-text line not yet linked to catalog */
  isManual?: boolean;
  saveAsType?: 'physical' | 'digital' | 'service';
};

type Tender = 'cash' | 'card' | 'bank' | 'mixed';
type PosMode = 'sale' | 'return';

function money(n: number) {
  return n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function lineTotal(l: CartLine) {
  return Math.round(l.quantity * l.unitPrice * 100) / 100;
}

const CASH_CHIPS = [100, 500, 1000, 2000, 5000];

export function PosTerminal({
  bootstrap,
  recentSales = [],
}: {
  bootstrap: PosBootstrap;
  recentSales?: PosTicketSummary[];
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [operationKey, renewOperationKey] = useOperationKey();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const activeRegisters = bootstrap.registers;
  const [registerId, setRegisterId] = useState(() => activeRegisters[0]?.id ?? '');
  const [shiftId, setShiftId] = useState<string | null>(() => {
    const reg = activeRegisters[0]?.id;
    return bootstrap.openShifts.find((s) => s.registerId === reg)?.id ?? null;
  });
  const [openingFloat, setOpeningFloat] = useState('0');

  const [mode, setMode] = useState<PosMode>('sale');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | 'all'>('all');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [products, setProducts] = useState<PosProductLite[]>(() => bootstrap.products);
  const [saveBusyKey, setSaveBusyKey] = useState<string | null>(null);
  const [partyName, setPartyName] = useState('Walk-in');
  // The picked customer's id, so points go to the right one when two share a name ('' = walk-in).
  const [partyId, setPartyId] = useState('');
  const [loyalty, setLoyalty] = useState<{ enabled: boolean; points: number; pointValue: number; minRedeemPoints: number } | null>(null);
  const [usePoints, setUsePoints] = useState('');
  /** Refund sheet: what comes back as points on a return of a bill paid with points (undefined while it loads). */
  const [returnPoints, setReturnPoints] = useState<{ points: number; amount: number } | null | undefined>(null);
  const [headerDiscount, setHeaderDiscount] = useState(0);
  const [discountId, setDiscountId] = useState('');
  const [invoiceKind, setInvoiceKind] = useState<'commercial' | 'tax_invoice'>('commercial');

  // Return mode
  const [ticketQuery, setTicketQuery] = useState('');
  const [sourceTicket, setSourceTicket] = useState<PosTicket | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [freeReturn, setFreeReturn] = useState(false);

  const [payOpen, setPayOpen] = useState(false);
  const [tender, setTender] = useState<Tender>('cash');
  const [cashTendered, setCashTendered] = useState('');
  const [mixedCash, setMixedCash] = useState('');
  const [mixedCard, setMixedCard] = useState('');
  const [lastDocId, setLastDocId] = useState<string | null>(null);
  const [lastShiftId, setLastShiftId] = useState<string | null>(null);

  // Shift close / Z
  const [closeOpen, setCloseOpen] = useState(false);
  const [zPreview, setZPreview] = useState<PosZReport | null>(null);
  const [closingCash, setClosingCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  // Hardware
  // The server cannot see the printer: both renders start from "…" and the browser fills it in after mount (React #418 on staging).
  const [thermal, setThermal] = useState<ThermalStatus>({ supported: false, connected: false, baudRate: 9600, label: '…' });
  const [serialSupported, setSerialSupported] = useState(false);
  useEffect(() => {
    setThermal(getThermalStatus());
    setSerialSupported(isWebSerialSupported());
  }, []);
  const [hwBusy, setHwBusy] = useState(false);
  const [openDrawerOnCash, setOpenDrawerOnCash] = useState(true);

  const register = activeRegisters.find((r) => r.id === registerId) ?? activeRegisters[0];
  const registerLabel = register ? `${register.code} · ${register.name}` : 'POS';

  useEffect(() => {
    const open = bootstrap.openShifts.find((s) => s.registerId === registerId);
    setShiftId(open?.id ?? null);
  }, [registerId, bootstrap.openShifts]);

  useEffect(() => {
    if (!payOpen) searchRef.current?.focus();
  }, [payOpen, cart.length, mode]);

  function refreshThermalStatus() {
    setThermal(getThermalStatus());
  }

  async function handleConnectPrinter() {
    setHwBusy(true);
    setError(null);
    const res = await connectThermalPrinter({ baudRate: 9600 });
    refreshThermalStatus();
    setHwBusy(false);
    if (!res.ok) setError(res.error ?? 'Connect failed');
    else setStatus('Thermal printer connected');
  }

  async function handleOpenDrawer() {
    setHwBusy(true);
    setError(null);
    const res = await openCashDrawer();
    refreshThermalStatus();
    setHwBusy(false);
    if (!res.ok) setError(res.error ?? 'Drawer failed');
    else setStatus('Drawer opened');
  }

  function handleOpenCustomerDisplay() {
    const w = openCustomerDisplayWindow();
    if (!w) setError('Pop-up blocked — allow pop-ups for customer display');
    else {
      setStatus('Customer display opened — drag to second screen');
      // re-publish current state shortly after open
      window.setTimeout(() => {
        publishPosDisplay({
          type: 'cart',
          storeName: bootstrap.tenantName,
          registerLabel,
          mode,
          lines: cart.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            amount: lineTotal(l),
          })),
          subtotal,
          discount: discountAmt,
          tax: vat,
          total,
          updatedAt: Date.now(),
        });
      }, 400);
    }
  }

  const filteredProducts = useMemo(() => {
    let list = products;
    if (category !== 'all') list = list.filter((p) => p.category === category);
    const q = query.trim().toLowerCase();
    if (!q) return list.slice(0, 48);
    return list
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q)) ||
          (p.category && p.category.toLowerCase().includes(q)),
      )
      .slice(0, 48);
  }, [products, category, query]);

  const cartSubtotal = useMemo(
    () => Math.round(cart.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100,
    [cart],
  );

  const saleDiscountAmt = useMemo(() => {
    if (mode === 'return') return 0;
    if (discountId) {
      const d = bootstrap.discounts.find((x) => x.id === discountId);
      if (d) {
        return d.discountType === 'percent'
          ? Math.round(((cartSubtotal * d.value) / 100) * 100) / 100
          : Math.min(cartSubtotal, d.value);
      }
    }
    return Math.min(cartSubtotal, Math.max(0, headerDiscount));
  }, [mode, discountId, bootstrap.discounts, cartSubtotal, headerDiscount]);

  const linkedReturnPreview = useMemo(() => {
    if (mode !== 'return') return null;
    return posLinkedReturnPreview({
      source:
        sourceTicket && !freeReturn
          ? {
              vatRate: sourceTicket.vatRate,
              discountTotal: sourceTicket.discountTotal,
              subtotal: sourceTicket.subtotal,
              taxTotal: sourceTicket.taxTotal,
              lines: sourceTicket.lines.map((l) => ({
                productId: l.productId,
                description: l.description,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                discountAmount: l.discountAmount,
              })),
              priorReturnLines: sourceTicket.priorReturnLines,
              alreadyReturnedNet: sourceTicket.alreadyReturnedNet,
            }
          : null,
      cart: cart.map((l) => ({
        productId: l.productId,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxStatus: products.find((p) => p.id === l.productId)?.taxStatus,
      })),
      freeReturn,
    });
  }, [mode, sourceTicket, freeReturn, cart, products]);

  const returnBlocked = linkedReturnPreview?.kind === 'invalid-quantity';
  const subtotal =
    linkedReturnPreview?.kind === 'ok' ? linkedReturnPreview.subtotal : cartSubtotal;
  const discountAmt =
    linkedReturnPreview?.kind === 'ok' ? linkedReturnPreview.headerDiscount : saleDiscountAmt;
  const net =
    linkedReturnPreview?.kind === 'ok'
      ? linkedReturnPreview.net
      : Math.round((cartSubtotal - saleDiscountAmt) * 100) / 100;
  const vatRate =
    linkedReturnPreview?.kind === 'ok'
      ? linkedReturnPreview.vatRate
      : mode === 'sale' && invoiceKind === 'tax_invoice' && bootstrap.vatRegistered
        ? bootstrap.vatRatePercent
        : 0;
  // VAT is on the goods that carry it, as the books post it. With exempt goods on the bill it is a receipt, not a tax invoice.
  const vatLines = useMemo(
    () =>
      cart.map((l) => ({
        description: l.description,
        lineTotal: Math.round(l.quantity * l.unitPrice * 100) / 100,
        taxStatus: products.find((p) => p.id === l.productId)?.taxStatus,
      })),
    [cart, products],
  );
  const exemptOnTaxBill = mode === 'sale' && vatRate > 0 ? exemptGoods(vatLines) : '';
  const vat =
    linkedReturnPreview?.kind === 'ok'
      ? linkedReturnPreview.vat
      : vatOn(taxableNetOf(vatLines, saleDiscountAmt), vatRate);
  const total =
    linkedReturnPreview?.kind === 'ok'
      ? linkedReturnPreview.total
      : Math.round((net + vat) * 100) / 100;

  // Loyalty points pay part of a sale (docs/LOYALTY_POINTS_DESIGN.md); the tender pays what is left (`due`).
  const pointsMax =
    mode === 'sale' && loyalty?.enabled && loyalty.points > 0 && loyalty.pointValue > 0
      ? Math.min(loyalty.points, Math.floor(total / loyalty.pointValue + 1e-9))
      : 0;
  const pointsNum = pointsMax > 0 ? Math.max(0, Math.floor(Number(usePoints.replace(/[^0-9]/g, '')) || 0)) : 0;
  const pointsPay = loyalty && pointsNum > 0 ? Math.min(total, Math.round(pointsNum * loyalty.pointValue * 100) / 100) : 0;
  const due = Math.round((total - pointsPay) * 100) / 100;
  const refundMoney = Math.round((total - (returnPoints?.amount ?? 0)) * 100) / 100;

  const cashNum = Number(String(cashTendered).replace(/[^0-9.]/g, '')) || 0;
  const change = tender === 'cash' ? Math.max(0, Math.round((cashNum - due) * 100) / 100) : 0;

  useEffect(() => {
    setUsePoints('');
    if (!partyId || mode !== 'sale') {
      setLoyalty(null);
      return;
    }
    let live = true;
    getCustomerPoints(partyId)
      .then((r) => {
        if (live) setLoyalty(r ? { enabled: r.enabled, points: r.points, pointValue: r.pointValue, minRedeemPoints: r.minRedeemPoints } : null);
      })
      .catch(() => live && setLoyalty(null));
    return () => {
      live = false;
    };
  }, [partyId, mode]);

  function choosePoints(raw: string) {
    setUsePoints(raw);
    const n = Math.max(0, Math.floor(Number(raw.replace(/[^0-9]/g, '')) || 0));
    const pay = loyalty ? Math.min(total, Math.round(n * loyalty.pointValue * 100) / 100) : 0;
    const left = Math.max(0, Math.round((total - pay) * 100) / 100);
    setCashTendered(String(left));
    setMixedCash(String(left));
    setMixedCard('0');
  }

  // Push cart to customer display
  useEffect(() => {
    if (!shiftId) {
      publishPosDisplay({
        type: 'idle',
        storeName: bootstrap.tenantName,
        registerLabel,
        updatedAt: Date.now(),
      });
      return;
    }
    publishPosDisplay({
      type: 'cart',
      storeName: bootstrap.tenantName,
      registerLabel,
      mode,
      lines: cart.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        amount: lineTotal(l),
      })),
      subtotal,
      discount: discountAmt,
      tax: vat,
      total,
      updatedAt: Date.now(),
    });
  }, [
    cart,
    subtotal,
    discountAmt,
    vat,
    total,
    mode,
    shiftId,
    bootstrap.tenantName,
    registerLabel,
  ]);

  async function switchMode(next: PosMode) {
    if (next === mode) return;
    if (next === 'return' && !bootstrap.canRefund) {
      setError('Refunds need a manager. Ask an Owner or Manager to process this return.');
      return;
    }
    if (cart.length > 0 && !(await askConfirm({ title: 'Switch mode and clear the cart?', message: 'The items in the cart are removed.', confirmLabel: 'Switch and clear', tone: 'warning' }))) return;
    setMode(next);
    setCart([]);
    setSourceTicket(null);
    setTicketQuery('');
    setFreeReturn(false);
    setReturnReason('');
    setError(null);
    setStatus(null);
    setPayOpen(false);
    setDiscountId('');
    setHeaderDiscount(0);
  }

  const addProduct = useCallback((p: PosProductLite, qty = 1) => {
    setCart((prev) => {
      const existing = prev.find((l) => l.productId === p.id);
      if (existing) {
        return prev.map((l) =>
          l.key === existing.key ? { ...l, quantity: l.quantity + qty } : l,
        );
      }
      return [
        ...prev,
        {
          key: `${p.id}-${Date.now()}`,
          productId: p.id,
          description: p.name,
          quantity: qty,
          unitPrice: p.sellPrice,
          sku: p.sku,
          isManual: false,
        },
      ];
    });
    setQuery('');
    setStatus(null);
    setError(null);
  }, []);

  function addManualLine(description: string) {
    const text = description.trim();
    if (!text) return;
    setCart((prev) => [
      ...prev,
      {
        key: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: null,
        description: text,
        quantity: 1,
        unitPrice: 0,
        sku: 'MANUAL',
        isManual: true,
        saveAsType: 'service',
      },
    ]);
    setQuery('');
    setStatus('Manual line — set price (posts as service revenue unless saved as product)');
    setError(null);
  }

  async function saveCartLineAsProduct(line: CartLine) {
    if (!line.isManual || line.productId) return;
    setSaveBusyKey(line.key);
    try {
      const res = await createQuickProduct({
        name: line.description.trim() || 'Item',
        productType: line.saveAsType ?? 'service',
        sellPrice: line.unitPrice,
        unitCost: 0,
      });
      if (!res.ok || !res.product) {
        setError(res.error ?? 'Could not save product');
        return;
      }
      const p = res.product;
      const lite: PosProductLite = {
        id: p.id,
        sku: p.sku,
        name: p.name,
        barcode: p.barcode,
        category:
          p.productType === 'service' ? 'Services' : p.productType === 'digital' ? 'Digital' : 'General',
        sellPrice: p.sellPrice,
        unitCost: p.unitCost,
        productType: p.productType,
        imageUrl: p.imageUrl,
        qtyOnHand: 0,
      };
      setProducts((prev) => (prev.some((x) => x.id === lite.id) ? prev : [lite, ...prev]));
      setCart((prev) =>
        prev.map((l) =>
          l.key === line.key
            ? {
                ...l,
                productId: p.id,
                sku: p.sku,
                description: p.name,
                unitPrice: l.unitPrice > 0 ? l.unitPrice : p.sellPrice,
                isManual: false,
                saveAsType: undefined,
              }
            : l,
        ),
      );
      setStatus(`Saved as ${p.productType} product ${p.sku}`);
      setError(null);
    } finally {
      setSaveBusyKey(null);
    }
  }

  function addReturnLine(line: {
    productId: string | null;
    description: string;
    unitPrice: number;
    remainingQty: number;
  }) {
    if (line.remainingQty <= 0) return;
    setCart((prev) => {
      const existing = prev.find(
        (l) => l.productId === line.productId && l.description === line.description,
      );
      if (existing) {
        const nextQty = Math.min(line.remainingQty, existing.quantity + 1);
        return prev.map((l) => (l.key === existing.key ? { ...l, quantity: nextQty } : l));
      }
      return [
        ...prev,
        {
          key: `ret-${line.productId ?? line.description}-${Date.now()}`,
          productId: line.productId,
          description: line.description,
          quantity: 1,
          unitPrice: line.unitPrice,
          maxQty: line.remainingQty,
        },
      ];
    });
  }

  function loadAllReturnable(ticket: PosTicket) {
    const lines: CartLine[] = ticket.lines
      .filter((l) => l.remainingQty > 0)
      .map((l) => ({
        key: `ret-${l.id}`,
        productId: l.productId,
        description: l.description,
        quantity: l.remainingQty,
        unitPrice: l.unitPrice,
        maxQty: l.remainingQty,
      }));
    setCart(lines);
  }

  function handleSearchSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    if (mode === 'return' && !freeReturn) {
      setError('In ticket return, pick lines from the ticket. Use Free return to scan products.');
      return;
    }
    const exact =
      products.find((p) => p.barcode && p.barcode === q) ||
      products.find((p) => p.sku.toLowerCase() === q.toLowerCase());
    if (exact) {
      addProduct(exact);
      return;
    }
    const first = filteredProducts[0];
    if (first) addProduct(first);
    else if (mode === 'sale' || freeReturn) {
      // Free-text line — posts as non-stock service (4000) unless saved as product
      addManualLine(q);
    } else {
      setError(`No product for “${q}”`);
    }
  }

  function setLinePrice(key: string, unitPrice: number) {
    setCart((prev) =>
      prev.map((l) => (l.key === key ? { ...l, unitPrice: Math.max(0, unitPrice) } : l)),
    );
  }

  function setLineSaveAsType(key: string, saveAsType: 'physical' | 'digital' | 'service') {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, saveAsType } : l)));
  }

  function setQty(key: string, quantity: number) {
    if (quantity <= 0) {
      setCart((prev) => prev.filter((l) => l.key !== key));
      return;
    }
    setCart((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const max = l.maxQty ?? Infinity;
        return { ...l, quantity: Math.min(max, quantity) };
      }),
    );
  }

  async function clearCart() {
    if (cart.length === 0) return;
    if (!(await askConfirm({ title: 'Clear the cart?', message: 'All items in the cart are removed.', confirmLabel: 'Clear cart', tone: 'warning' }))) return;
    setCart([]);
  }

  function doOpenShift() {
    if (!registerId) return;
    setError(null);
    startTransition(async () => {
      const res = await openPosShift({
        registerId,
        openingFloat: Number(String(openingFloat).replace(/[^0-9.]/g, '')) || 0,
      });
      if (!res.ok || !res.shiftId) {
        setError(res.error ?? 'Could not open shift');
        return;
      }
      setShiftId(res.shiftId);
      setStatus('Shift opened');
    });
  }

  function openCloseShift() {
    if (!shiftId) return;
    if (cart.length > 0) {
      setError('Clear or complete the cart before closing the shift.');
      return;
    }
    setError(null);
    setCloseOpen(true);
    setZPreview(null);
    startTransition(async () => {
      const res = await previewShiftZReport(shiftId);
      if (!res.ok || !res.report) {
        setError(res.error ?? 'Could not load Z-report');
        setCloseOpen(false);
        return;
      }
      setZPreview(res.report);
      setClosingCash(String(res.report.expectedCash));
    });
  }

  function doCloseShift() {
    if (!shiftId) return;
    const count = Number(String(closingCash).replace(/[^0-9.]/g, '')) || 0;
    setError(null);
    startTransition(async () => {
      const res = await closePosShift({
        shiftId,
        closingCashCount: count,
        notes: closeNotes || undefined,
      });
      if (!res.ok) {
        setError(res.error ?? 'Close failed');
        return;
      }
      const closedId = shiftId;
      setCloseOpen(false);
      setZPreview(null);
      setShiftId(null);
      setLastShiftId(closedId);
      setStatus('Shift closed');
      const effects = posPrintEffects(register?.printMode);
      if (effects.autoprintZ) {
        window.open(`/pos/z-report/${closedId}?autoprint=1`, '_blank', 'noopener,width=480,height=800');
      }
      if (effects.thermalZ && res.report) {
        const r = res.report;
        const lines = [
          `${r.registerCode} ${r.registerName}`,
          `Status: ${r.status}`,
          `Sales: ${r.salesCount} / ${r.salesTotal.toFixed(2)}`,
          `Returns: ${r.returnsCount} / ${r.returnsTotal.toFixed(2)}`,
          `Net: ${r.netSales.toFixed(2)}`,
          `Float: ${r.openingFloat.toFixed(2)}`,
          `Cash in: ${r.cashIn.toFixed(2)}`,
          `Cash out: ${r.cashOut.toFixed(2)}`,
          `Expected: ${r.expectedCash.toFixed(2)}`,
          `Counted: ${r.closingCashCount?.toFixed(2) ?? '-'}`,
          `Variance: ${r.varianceCash?.toFixed(2) ?? '-'}`,
        ];
        void printThermalZReport(lines).then(refreshThermalStatus);
      }
    });
  }

  function doLookupTicket(q?: string) {
    const raw = (q ?? ticketQuery).trim();
    if (!raw) {
      setError('Enter a receipt number');
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await lookupPosSale(raw);
      if (!res.ok || !res.ticket) {
        setError(res.error ?? 'Not found');
        setSourceTicket(null);
        return;
      }
      setSourceTicket(res.ticket);
      setPartyName(res.ticket.partyName);
      setPartyId(bootstrap.partyOptions.find((p) => p.name === res.ticket!.partyName)?.id ?? '');
      setFreeReturn(false);
      setCart([]);
      setStatus(`Loaded ${res.ticket.documentNumber}`);
    });
  }

  function openPay() {
    if (cart.length === 0) {
      setError(mode === 'return' ? 'Add return lines first' : 'Add items to cart first');
      return;
    }
    if (!shiftId) {
      setError('Open a shift for this register first');
      return;
    }
    if (mode === 'return' && !freeReturn && !sourceTicket) {
      setError('Lookup a ticket or enable free return');
      return;
    }
    if (returnBlocked && linkedReturnPreview?.kind === 'invalid-quantity') {
      setError(
        `Return qty ${linkedReturnPreview.enteredQty} exceeds remaining ${linkedReturnPreview.remainingQty}`,
      );
      return;
    }
    setError(null);
    setTender('cash');
    setUsePoints('');
    setCashTendered(String(total));
    setMixedCash(String(total));
    setMixedCard('0');
    setReturnPoints(null);
    if (mode === 'return' && !freeReturn && sourceTicket) {
      setReturnPoints(undefined);
      void previewReturnPoints(sourceTicket.id, total)
        .then((r) => setReturnPoints(r))
        .catch(() => setReturnPoints(null));
    }
    setPayOpen(true);
  }

  async function finishPrint(
    id: string,
    opts?: { kickDrawer?: boolean; mode?: 'sale' | 'return'; printedTotal?: number },
  ) {
    const printMode = register?.printMode ?? 'browser';
    const effects = posPrintEffects(printMode);
    const saleMode = opts?.mode ?? mode;
    const displayTotal = opts?.printedTotal ?? total;

    publishPosDisplay({
      type: 'thankyou',
      storeName: bootstrap.tenantName,
      registerLabel,
      total: displayTotal,
      mode: saleMode,
      updatedAt: Date.now(),
    });
    window.setTimeout(() => {
      publishPosDisplay({
        type: 'idle',
        storeName: bootstrap.tenantName,
        registerLabel,
        updatedAt: Date.now(),
      });
    }, 6000);

    if (effects.autoprintReceipt) {
      window.open(`/pos/receipt/${id}?autoprint=1`, '_blank', 'noopener,width=420,height=720');
    }

    if (effects.thermalReceipt) {
      try {
        const data = await getPosReceiptData(id);
        if (data) {
          const store =
            data.company?.tradingName || data.company?.legalName || bootstrap.tenantName;
          const res = await printThermalReceipt({
            storeName: store,
            registerLabel: data.register
              ? `${data.register.code} · ${data.register.name}`
              : registerLabel,
            title:
              data.doc.documentType === 'sales_return' || data.doc.posMode === 'return'
                ? 'RETURN / REFUND'
                : data.taxInvoice
                  ? 'TAX INVOICE'
                  : 'SALES RECEIPT',
            documentNumber: data.doc.taxInvoiceNumber || data.doc.documentNumber,
            dateLabel: data.taxInvoice
              ? [`Date: ${data.taxInvoice.date}`, data.taxInvoice.supplied && `Date of supply: ${data.taxInvoice.supplied}`].filter(Boolean).join('\n')
              : data.doc.issueDate,
            sellerLines: data.taxInvoice?.seller,
            customerLines: data.taxInvoice?.buyer,
            customer: data.party?.displayName || data.party?.name || 'Walk-in',
            paymentMode: data.doc.paymentMode ?? undefined,
            lines: data.lines.map((l) => ({
              description: l.description,
              quantity: Number(l.quantity),
              amount: Number(l.lineTotal),
            })),
            subtotal: Number(data.doc.subtotal),
            tax: Number(data.doc.taxTotal),
            total: Number(data.doc.total),
            footer: [await pointsFooter(id), data.register?.receiptFooter ?? register?.receiptFooter].filter(Boolean).join('\n') || undefined,
            paperChars: 42,
          });
          refreshThermalStatus();
          if (!res.ok) {
            console.warn('[POS] Thermal print:', res.error);
            if (printMode === 'thermal') {
              window.open(
                `/pos/receipt/${id}?autoprint=1`,
                '_blank',
                'noopener,width=420,height=720',
              );
              setError(res.error ?? 'Thermal failed — opened browser print');
            }
          }
        }
      } catch (e) {
        console.warn('[POS] Thermal print error', e);
      }
    }

    if (effects.kickDrawerOnCash && opts?.kickDrawer && openDrawerOnCash) {
      const drawer = await openCashDrawer();
      refreshThermalStatus();
      if (!drawer.ok) console.warn('[POS] Drawer:', drawer.error);
    }
  }

  function completeSale() {
    if (!shiftId || !registerId) return;
    if (pointsNum > 0 && loyalty) {
      if (pointsNum > pointsMax) {
        setError(`Use up to ${pointsMax} points on this bill.`);
        return;
      }
      if (pointsNum < loyalty.minRedeemPoints) {
        setError(`Points pay from ${loyalty.minRedeemPoints} points.`);
        return;
      }
    }
    if (tender === 'cash' && cashNum + 0.001 < due) {
      setError(pointsPay > 0 ? 'Cash tendered is less than what is left after points' : 'Cash tendered is less than total');
      return;
    }
    if (tender === 'mixed') {
      const c = Number(mixedCash) || 0;
      const card = Number(mixedCard) || 0;
      if (Math.round((c + card) * 100) / 100 + 0.001 < due) {
        setError('Mixed tenders must cover total');
        return;
      }
    }

    setError(null);
    startTransition(async () => {
      const res = await completePosSale({
        operationKey,
        registerId,
        shiftId,
        partyName: partyName || 'Walk-in',
        partyId: partyId || null,
        ...(pointsNum > 0 ? { loyaltyPoints: pointsNum } : {}),
        invoiceKind: bootstrap.vatRegistered ? invoiceKind : 'commercial',
        tender,
        cashAmount:
          tender === 'cash' ? cashNum : tender === 'mixed' ? Number(mixedCash) || 0 : 0,
        cardAmount: tender === 'card' ? due : tender === 'mixed' ? Number(mixedCard) || 0 : 0,
        bankAmount: tender === 'bank' ? due : 0,
        headerDiscount: discountId ? 0 : discountAmt,
        discountId: discountId || null,
        lines: cart.map((l) => ({
          productId: l.productId,
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
        })),
      });

      if (!res.ok || !res.id) {
        setError(res.error ?? 'Sale failed');
        return;
      }

      renewOperationKey();
      setLastDocId(res.id);
      setCart([]);
      setPayOpen(false);
      setDiscountId('');
      setHeaderDiscount(0);
      setInvoiceKind('commercial');
      setUsePoints('');
      if (partyId) void getCustomerPoints(partyId).then((r) => r && setLoyalty({ enabled: r.enabled, points: r.points, pointValue: r.pointValue, minRedeemPoints: r.minRedeemPoints })).catch(() => undefined);
      setStatus(`Sale ${res.documentNumber} complete`);
      const kick = tender === 'cash' || tender === 'mixed';
      await finishPrint(res.id, { kickDrawer: kick, mode: 'sale' });
      searchRef.current?.focus();
    });
  }

  function completeReturn() {
    if (!shiftId || !registerId) return;
    if (returnBlocked) return;
    const refundTender = tender === 'mixed' ? 'cash' : tender;
    setError(null);
    startTransition(async () => {
      const res = await completePosReturn({
        operationKey,
        registerId,
        shiftId,
        sourcePosSaleId: freeReturn ? null : sourceTicket?.id ?? null,
        partyName: partyName || sourceTicket?.partyName || 'Walk-in',
        refundTender: refundTender as 'cash' | 'card' | 'bank',
        reason: returnReason || undefined,
        lines: cart.map((l) => ({
          productId: l.productId,
          description: l.description,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
        })),
      });

      if (!res.ok || !res.id) {
        setError(res.error ?? 'Return failed');
        return;
      }

      renewOperationKey();
      setLastDocId(res.id);
      setCart([]);
      setPayOpen(false);
      setSourceTicket(null);
      setTicketQuery('');
      setReturnReason('');
      setFreeReturn(false);
      setReturnPoints(null);
      if (partyId) void getCustomerPoints(partyId).then((r) => r && setLoyalty({ enabled: r.enabled, points: r.points, pointValue: r.pointValue, minRedeemPoints: r.minRedeemPoints })).catch(() => undefined);
      setStatus(`Return ${res.documentNumber} complete`);
      const kick = refundTender === 'cash';
      await finishPrint(res.id, { kickDrawer: kick, mode: 'return' });
      searchRef.current?.focus();
    });
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F4') {
        e.preventDefault();
        if (!payOpen) openPay();
      }
      if (e.key === 'Escape' && payOpen) {
        e.preventDefault();
        setPayOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (activeRegisters.length === 0) {
    return (
      <div className="pos-root">
        <div className="pos-empty">
          <h1>No POS registers</h1>
          <p>Add a register under Company → Sales Settings.</p>
          <Link href="/company/sales#pos-registers">Open Sales Settings</Link>
        </div>
      </div>
    );
  }

  return (
    <div className={`pos-root ${mode === 'return' ? 'pos-mode-return' : ''}`}>
      <header className="pos-topbar">
        <div className="pos-brand">
          <strong>{bootstrap.tenantName}</strong>
          <span>POS</span>
        </div>
        <div className="pos-mode-toggle" role="tablist" aria-label="POS mode">
          <button
            type="button"
            role="tab"
            className={mode === 'sale' ? 'active' : ''}
            onClick={() => switchMode('sale')}
          >
            Sale
          </button>
          <button
            type="button"
            role="tab"
            className={mode === 'return' ? 'active return' : ''}
            onClick={() => switchMode('return')}
            disabled={!bootstrap.canRefund}
            title={bootstrap.canRefund ? undefined : 'Refunds need a manager'}
          >
            Return
          </button>
        </div>
        <div className="pos-top-fields">
          <label>
            Register
            <select
              value={registerId}
              onChange={(e) => setRegisterId(e.target.value)}
              disabled={pending}
            >
              {activeRegisters.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} — {r.name}
                </option>
              ))}
            </select>
          </label>
          <span className="pos-chip">{shiftId ? 'Shift open' : 'No shift'}</span>
          <span className="pos-chip muted">{bootstrap.cashierName}</span>
        </div>
        <div className="pos-top-actions">
          {shiftId ? (
            <button type="button" className="pos-link-btn" onClick={openCloseShift} disabled={pending}>
              Close shift
            </button>
          ) : null}
          {lastDocId ? (
            <Link className="pos-link-btn" href={`/pos/receipt/${lastDocId}`} target="_blank">
              Last receipt
            </Link>
          ) : null}
          {lastShiftId ? (
            <Link className="pos-link-btn" href={`/pos/z-report/${lastShiftId}`} target="_blank">
              Last Z-report
            </Link>
          ) : null}
          <Link className="pos-link-btn" href="/sales/pos">
            History
          </Link>
          <Link className="pos-link-btn" href="/sales/pos/shifts">
            Shifts
          </Link>
          <Link className="pos-link-btn" href="/">
            Exit
          </Link>
        </div>
      </header>

      <div className="pos-hw-bar">
        <span className={`pos-hw-status ${thermal.connected ? 'ok' : serialSupported ? 'warn' : ''}`}>
          Printer: {thermal.label}
        </span>
        <button
          type="button"
          className="pos-link-btn small"
          disabled={hwBusy || !serialSupported}
          onClick={handleConnectPrinter}
          title={
            serialSupported
              ? 'Connect USB thermal printer (Web Serial)'
              : 'Requires Chrome/Edge on HTTPS or localhost'
          }
        >
          Connect printer
        </button>
        <button
          type="button"
          className="pos-link-btn small"
          disabled={hwBusy}
          onClick={handleOpenDrawer}
          title="Open cash drawer via printer"
        >
          Open drawer
        </button>
        <button type="button" className="pos-link-btn small" onClick={handleOpenCustomerDisplay}>
          Customer display
        </button>
        <label className="pos-hw-status" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={openDrawerOnCash}
            onChange={(e) => setOpenDrawerOnCash(e.target.checked)}
          />
          Auto drawer on cash
        </label>
        {register?.printMode ? (
          <span className="pos-hw-status">
            Mode:{' '}
            {posPrintModeLabel(register.printMode)}
          </span>
        ) : null}
      </div>

      {!shiftId ? (
        <div className="pos-shift-gate">
          <div className="pos-shift-card">
            <h2>Open shift — {register?.name}</h2>
            <p>Enter opening cash float, then start selling on this counter.</p>
            <label>
              Opening float (LKR)
              <input
                value={openingFloat}
                onChange={(e) => setOpeningFloat(e.target.value)}
                inputMode="decimal"
              />
            </label>
            <button type="button" className="pos-btn primary" disabled={pending} onClick={doOpenShift}>
              {pending ? 'Opening…' : 'Open shift & sell'}
            </button>
            {error ? <p className="pos-error">{error}</p> : null}
          </div>
        </div>
      ) : (
        <div className="pos-main">
          <section className="pos-catalog">
            {mode === 'return' && !freeReturn ? (
              <>
                <form
                  className="pos-search-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    doLookupTicket();
                  }}
                >
                  <input
                    ref={searchRef}
                    className="pos-search pos-search-return"
                    value={ticketQuery}
                    onChange={(e) => setTicketQuery(e.target.value)}
                    placeholder="Scan / type receipt no. (e.g. POS-…)"
                    autoComplete="off"
                    autoFocus
                  />
                  <button type="submit" className="pos-btn" disabled={pending}>
                    Find
                  </button>
                </form>
                <div className="pos-return-tools">
                  <button
                    type="button"
                    className="pos-btn"
                    onClick={() => {
                      setFreeReturn(true);
                      setSourceTicket(null);
                      setCart([]);
                      setStatus('Free return — scan or pick products');
                    }}
                  >
                    Free return (no ticket)
                  </button>
                </div>
                {sourceTicket ? (
                  <div className="pos-ticket-box">
                    <div className="pos-ticket-head">
                      <div>
                        <strong>{sourceTicket.documentNumber}</strong>
                        <span>
                          {sourceTicket.issueDate} · {sourceTicket.partyName} · LKR{' '}
                          {money(sourceTicket.total)}
                          {sourceTicket.invoiceKind === 'tax_invoice' && sourceTicket.vatRate > 0
                            ? ` · TAX ${sourceTicket.vatRate}%`
                            : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="pos-btn"
                        onClick={() => loadAllReturnable(sourceTicket)}
                      >
                        Return all remaining
                      </button>
                    </div>
                    <div className="pos-ticket-lines">
                      {sourceTicket.lines.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          className="pos-ticket-line"
                          disabled={l.remainingQty <= 0}
                          onClick={() =>
                            addReturnLine({
                              productId: l.productId,
                              description: l.description,
                              unitPrice: l.unitPrice,
                              remainingQty: l.remainingQty,
                            })
                          }
                        >
                          <span>
                            <strong>{l.description}</strong>
                            <em>
                              Sold {l.quantity} · left {l.remainingQty} · LKR {money(l.unitPrice)}
                            </em>
                          </span>
                          <span className="add">+ Return</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="pos-recent">
                    <p className="pos-muted">Recent POS sales — tap to load</p>
                    <div className="pos-recent-list">
                      {recentSales.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className="pos-recent-row"
                          onClick={() => {
                            setTicketQuery(s.documentNumber);
                            doLookupTicket(s.documentNumber);
                          }}
                        >
                          <strong>{s.documentNumber}</strong>
                          <span>
                            {s.issueDate} · {s.partyName}
                          </span>
                          <em>LKR {money(s.total)}</em>
                        </button>
                      ))}
                      {recentSales.length === 0 ? (
                        <p className="pos-muted">No recent sales.</p>
                      ) : null}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                {mode === 'return' && freeReturn ? (
                  <div className="pos-return-tools">
                    <button
                      type="button"
                      className="pos-btn"
                      onClick={() => {
                        setFreeReturn(false);
                        setCart([]);
                      }}
                    >
                      ← Back to ticket lookup
                    </button>
                    <span className="pos-chip return-chip">Free return</span>
                  </div>
                ) : null}
                <form className="pos-search-row" onSubmit={handleSearchSubmit}>
                  <input
                    ref={searchRef}
                    className="pos-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Scan barcode, search, or free-text line…"
                    autoComplete="off"
                    autoFocus
                  />
                  <button type="submit" className="pos-btn">
                    Add
                  </button>
                </form>
                {query.trim() && filteredProducts.length === 0 ? (
                  <p className="pos-muted" style={{ margin: '0 0 8px' }}>
                    No catalog match — press Enter to add as free text (service revenue default).
                  </p>
                ) : null}
                <div className="pos-cats">
                  <button
                    type="button"
                    className={category === 'all' ? 'active' : ''}
                    onClick={() => setCategory('all')}
                  >
                    All
                  </button>
                  {bootstrap.categories.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={category === c ? 'active' : ''}
                      onClick={() => setCategory(c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <div className="pos-tiles">
                  {filteredProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className="pos-tile"
                      onClick={() => addProduct(p)}
                    >
                      <div className="pos-tile-img">
                        {p.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.imageUrl} alt="" />
                        ) : (
                          <span>{p.name.slice(0, 1)}</span>
                        )}
                      </div>
                      <div className="pos-tile-body">
                        <strong>{p.name}</strong>
                        <em>LKR {money(p.sellPrice)}</em>
                      </div>
                    </button>
                  ))}
                  {filteredProducts.length === 0 ? (
                    <p className="pos-muted">No products match.</p>
                  ) : null}
                </div>
              </>
            )}
          </section>

          <section className="pos-cart">
            <div className="pos-cart-head">
              <label>
                Customer
                <select
                  value={partyId}
                  onChange={(e) => {
                    setPartyId(e.target.value);
                    setPartyName(bootstrap.partyOptions.find((p) => p.id === e.target.value)?.name ?? 'Walk-in');
                  }}
                >
                  <option value="">Walk-in</option>
                  {bootstrap.partyOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code ? `${p.code} — ` : ''}
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {mode === 'sale' && bootstrap.vatRegistered ? (
                <label>
                  Kind
                  <select
                    value={invoiceKind}
                    onChange={(e) => setInvoiceKind(e.target.value as 'commercial' | 'tax_invoice')}
                  >
                    <option value="commercial">Commercial</option>
                    <option value="tax_invoice">TAX INVOICE</option>
                  </select>
                </label>
              ) : mode === 'return' ? (
                <label>
                  Reason
                  <input
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Optional"
                  />
                </label>
              ) : null}
            </div>

            {mode === 'return' && sourceTicket && !freeReturn ? (
              <p className="pos-cart-banner">
                Returning from <strong>{sourceTicket.documentNumber}</strong>
                {sourceTicket.invoiceKind === 'tax_invoice' && sourceTicket.vatRate > 0
                  ? ` · original TAX ${sourceTicket.vatRate}%`
                  : ' · original commercial'}
              </p>
            ) : null}
            {mode === 'return' && freeReturn ? (
              <p className="pos-cart-banner warn">Free return — not linked to a ticket</p>
            ) : null}

            {exemptOnTaxBill ? (
              <p className="pos-cart-banner" role="status" data-testid="pos-exempt-note">
                Exempt from VAT: {exemptOnTaxBill}. This bill prints as a receipt with VAT on the other items, not as a tax invoice. If the
                customer needs a tax invoice, sell the exempt items on a separate bill.
              </p>
            ) : null}

            <div className="pos-cart-lines">
              {cart.length === 0 ? (
                <p className="pos-muted">
                  {mode === 'return'
                    ? 'Return cart empty — pick ticket lines or free-return products.'
                    : 'Cart empty — scan or tap a product.'}
                </p>
              ) : (
                cart.map((l) => (
                  <div key={l.key} className={`pos-line ${l.isManual ? 'pos-line-manual' : ''}`}>
                    <div className="pos-line-main">
                      <strong>
                        {l.isManual ? <em className="pos-manual-tag">Manual · </em> : null}
                        {l.description}
                      </strong>
                      <span>
                        {l.isManual ? (
                          <label className="pos-price-edit">
                            LKR
                            <input
                              inputMode="decimal"
                              value={l.unitPrice || ''}
                              placeholder="Price"
                              onChange={(e) =>
                                setLinePrice(
                                  l.key,
                                  Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0,
                                )
                              }
                            />
                          </label>
                        ) : (
                          <>LKR {money(l.unitPrice)}</>
                        )}
                        {l.maxQty != null ? ` · max ${l.maxQty}` : ''}
                        {l.sku && !l.isManual ? ` · ${l.sku}` : ''}
                      </span>
                      {l.isManual && !l.productId ? (
                        <div className="pos-save-as">
                          <select
                            value={l.saveAsType ?? 'service'}
                            onChange={(e) =>
                              setLineSaveAsType(
                                l.key,
                                e.target.value as 'physical' | 'digital' | 'service',
                              )
                            }
                            aria-label="Save as product type"
                          >
                            <option value="service">Service</option>
                            <option value="physical">Physical</option>
                            <option value="digital">Digital</option>
                          </select>
                          <button
                            type="button"
                            className="pos-btn pos-save-as-btn"
                            disabled={saveBusyKey === l.key || !l.description.trim()}
                            onClick={() => saveCartLineAsProduct(l)}
                          >
                            {saveBusyKey === l.key ? '…' : 'Save as product'}
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="pos-line-qty">
                      <button type="button" onClick={() => setQty(l.key, l.quantity - 1)}>
                        −
                      </button>
                      <input
                        value={l.quantity}
                        onChange={(e) =>
                          setQty(l.key, Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0)
                        }
                      />
                      <button type="button" onClick={() => setQty(l.key, l.quantity + 1)}>
                        +
                      </button>
                    </div>
                    <div className="pos-line-amt">LKR {money(lineTotal(l))}</div>
                    <button type="button" className="pos-line-void" onClick={() => setQty(l.key, 0)}>
                      ×
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="pos-cart-foot">
              {mode === 'sale' ? (
                <div className="pos-disc-row">
                  <label>
                    Discount scheme
                    <select
                      value={discountId}
                      onChange={(e) => {
                        setDiscountId(e.target.value);
                        if (e.target.value) setHeaderDiscount(0);
                      }}
                    >
                      <option value="">None</option>
                      {bootstrap.discounts.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Manual disc.
                    <input
                      inputMode="decimal"
                      value={headerDiscount || ''}
                      disabled={Boolean(discountId)}
                      onChange={(e) =>
                        setHeaderDiscount(
                          Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0,
                        )
                      }
                    />
                  </label>
                </div>
              ) : null}
              <div className="pos-totals">
                <div>
                  <span>Subtotal</span>
                  <strong>LKR {money(subtotal)}</strong>
                </div>
                {mode === 'sale' || discountAmt > 0 ? (
                  <div>
                    <span>Discount</span>
                    <strong>LKR {money(discountAmt)}</strong>
                  </div>
                ) : null}
                {vat > 0 ? (
                  <div>
                    <span>VAT {vatRate}%</span>
                    <strong>LKR {money(vat)}</strong>
                  </div>
                ) : null}
                {returnBlocked && linkedReturnPreview?.kind === 'invalid-quantity' ? (
                  <p className="pos-muted" style={{ margin: '4px 0 0' }}>
                    Qty {linkedReturnPreview.enteredQty} exceeds remaining{' '}
                    {linkedReturnPreview.remainingQty} on this ticket.
                  </p>
                ) : null}
                <div className="grand">
                  <span>{mode === 'return' ? 'Refund total' : 'Total'}</span>
                  <strong>LKR {money(total)}</strong>
                </div>
              </div>
              <div className="pos-cart-actions">
                <button type="button" className="pos-btn" onClick={clearCart} disabled={cart.length === 0}>
                  Clear
                </button>
                <button
                  type="button"
                  className={`pos-btn primary pay ${mode === 'return' ? 'refund' : ''}`}
                  onClick={openPay}
                  disabled={cart.length === 0 || pending || returnBlocked}
                >
                  {mode === 'return' ? `REFUND · LKR ${money(total)}` : `PAY · LKR ${money(total)}`}
                </button>
              </div>
              <p className="pos-hotkeys">
                {mode === 'return'
                  ? 'F4 Refund · Find ticket or free return'
                  : 'F4 Pay · Enter add scan · Esc close pay'}
              </p>
            </div>
          </section>
        </div>
      )}

      {error ? <div className="pos-toast error">{error}</div> : null}
      {status ? <div className="pos-toast ok">{status}</div> : null}

      {closeOpen ? (
        <div className="pos-pay-backdrop" role="dialog" aria-modal="true">
          <div className="pos-pay-sheet pos-z-sheet">
            <header>
              <h2>Close shift · Z-report</h2>
              <button type="button" className="pos-btn" onClick={() => setCloseOpen(false)}>
                Cancel
              </button>
            </header>
            {!zPreview ? (
              <p className="pos-muted">Loading totals…</p>
            ) : (
              <>
                <p className="pos-muted">
                  {zPreview.registerCode} — {zPreview.registerName}
                  <br />
                  Opened {new Date(zPreview.openedAt).toLocaleString()}
                </p>
                <div className="pos-z-grid">
                  <div>
                    <span>Sales ({zPreview.salesCount})</span>
                    <strong>LKR {money(zPreview.salesTotal)}</strong>
                  </div>
                  <div>
                    <span>Returns ({zPreview.returnsCount})</span>
                    <strong>LKR {money(zPreview.returnsTotal)}</strong>
                  </div>
                  <div>
                    <span>Net</span>
                    <strong>LKR {money(zPreview.netSales)}</strong>
                  </div>
                  <div>
                    <span>Cash in</span>
                    <strong>LKR {money(zPreview.cashIn)}</strong>
                  </div>
                  <div>
                    <span>Cash out (refunds)</span>
                    <strong>LKR {money(zPreview.cashOut)}</strong>
                  </div>
                  <div>
                    <span>Opening float</span>
                    <strong>LKR {money(zPreview.openingFloat)}</strong>
                  </div>
                  <div className="grand">
                    <span>Expected cash in drawer</span>
                    <strong>LKR {money(zPreview.expectedCash)}</strong>
                  </div>
                </div>
                <div className="pos-z-tenders">
                  <p>
                    Sales tender — Cash {money(zPreview.tenderSales.cash)} · Card{' '}
                    {money(zPreview.tenderSales.card)} · Bank {money(zPreview.tenderSales.bank)} · Mixed{' '}
                    {money(zPreview.tenderSales.mixed)}
                    {zPreview.tenderSales.points > 0 ? ` · Points ${money(zPreview.tenderSales.points)}` : ''}
                  </p>
                </div>
                <div className="pos-cash-block">
                  <label>
                    Counted cash in drawer *
                    <input
                      value={closingCash}
                      onChange={(e) => setClosingCash(e.target.value)}
                      inputMode="decimal"
                      autoFocus
                    />
                  </label>
                  <p className="pos-change">
                    Variance{' '}
                    <strong
                      className={
                        (Number(closingCash) || 0) - zPreview.expectedCash === 0
                          ? ''
                          : (Number(closingCash) || 0) - zPreview.expectedCash > 0
                            ? 'pos-var-over'
                            : 'pos-var-short'
                      }
                    >
                      LKR{' '}
                      {money(
                        Math.round(((Number(closingCash) || 0) - zPreview.expectedCash) * 100) / 100,
                      )}
                    </strong>
                  </p>
                  <label>
                    Notes
                    <input
                      value={closeNotes}
                      onChange={(e) => setCloseNotes(e.target.value)}
                      placeholder="Optional"
                    />
                  </label>
                </div>
                {error ? <p className="pos-error">{error}</p> : null}
                <button
                  type="button"
                  className="pos-btn primary pay wide"
                  disabled={pending}
                  onClick={doCloseShift}
                >
                  {pending ? 'Closing…' : 'Close shift & print Z'}
                </button>
              </>
            )}
          </div>
        </div>
      ) : null}

      {payOpen ? (
        <div className="pos-pay-backdrop" role="dialog" aria-modal="true">
          <div className="pos-pay-sheet">
            <header>
              <h2>{mode === 'return' ? 'Refund payment' : 'Take payment'}</h2>
              <button type="button" className="pos-btn" onClick={() => setPayOpen(false)}>
                Close
              </button>
            </header>
            <p className="pos-pay-total">
              {mode === 'return' ? 'Refund' : 'Total due'}{' '}
              <strong>LKR {money(total)}</strong>
            </p>
            {pointsMax > 0 && loyalty ? (
              <div className="pos-cash-block pos-points-block">
                <label>
                  Pay with points
                  <input className="input" value={usePoints} onChange={(e) => choosePoints(e.target.value)} inputMode="numeric" placeholder="0" />
                </label>
                <div className="pos-chips">
                  <button type="button" onClick={() => choosePoints(String(pointsMax))}>
                    Use {pointsMax.toLocaleString('en-LK')}
                  </button>
                  {usePoints ? (
                    <button type="button" onClick={() => choosePoints('')}>
                      None
                    </button>
                  ) : null}
                </div>
                <p className="pos-muted">
                  {partyName} has {loyalty.points.toLocaleString('en-LK')} points · one point pays LKR {money(loyalty.pointValue)}
                  {loyalty.minRedeemPoints > 0 ? ` · from ${loyalty.minRedeemPoints} points` : ''}
                </p>
                {pointsPay > 0 ? (
                  <p className="pos-change">
                    Points pay <strong>LKR {money(pointsPay)}</strong> · left to pay <strong>LKR {money(due)}</strong>
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="pos-tender-tabs">
              {(mode === 'return'
                ? (['cash', 'card', 'bank'] as Tender[])
                : (['cash', 'card', 'bank', 'mixed'] as Tender[])
              ).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={tender === t ? 'active' : ''}
                  onClick={() => setTender(t)}
                >
                  {t === 'cash' ? 'Cash' : t === 'card' ? 'Card' : t === 'bank' ? 'Bank' : 'Mixed'}
                </button>
              ))}
            </div>

            {mode === 'sale' && tender === 'cash' ? (
              <div className="pos-cash-block">
                <label>
                  Cash tendered
                  <input
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    inputMode="decimal"
                    autoFocus
                  />
                </label>
                <div className="pos-chips">
                  <button type="button" onClick={() => setCashTendered(String(due))}>
                    Exact
                  </button>
                  {CASH_CHIPS.map((c) => (
                    <button key={c} type="button" onClick={() => setCashTendered(String(c))}>
                      {c}
                    </button>
                  ))}
                </div>
                <p className="pos-change">
                  Change <strong>LKR {money(change)}</strong>
                </p>
              </div>
            ) : null}

            {mode === 'sale' && tender === 'mixed' ? (
              <div className="pos-cash-block">
                <label>
                  Cash
                  <input
                    value={mixedCash}
                    onChange={(e) => setMixedCash(e.target.value)}
                    inputMode="decimal"
                  />
                </label>
                <label>
                  Card
                  <input
                    value={mixedCard}
                    onChange={(e) => setMixedCard(e.target.value)}
                    inputMode="decimal"
                  />
                </label>
              </div>
            ) : null}

            {mode === 'return' && returnPoints ? (
              <div className="pos-cash-block pos-points-block">
                <p className="pos-change">
                  Points back <strong>{returnPoints.points.toLocaleString('en-LK')}</strong> (LKR {money(returnPoints.amount)}) · pay out{' '}
                  <strong>LKR {money(refundMoney)}</strong>
                </p>
                <p className="pos-muted">This bill was paid partly with points, so they go back to the customer first.</p>
              </div>
            ) : null}
            {mode === 'return' ? (
              <p className="pos-muted">
                {returnPoints === undefined
                  ? 'Checking points on this bill…'
                  : <>Refund posts as sales return, restocks physical items, and pays out via{' '}
                    {tender === 'cash' ? 'Cash' : tender === 'card' ? 'Card clearing' : 'Bank'}.</>}
              </p>
            ) : null}

            {error ? <p className="pos-error">{error}</p> : null}

            <button
              type="button"
              className={`pos-btn primary pay wide ${mode === 'return' ? 'refund' : ''}`}
              disabled={pending || returnBlocked || (mode === 'return' && returnPoints === undefined)}
              onClick={mode === 'return' ? completeReturn : completeSale}
            >
              {pending
                ? 'Posting…'
                : mode === 'return'
                  ? `Complete refund · LKR ${money(refundMoney)}${returnPoints ? ' + points' : ''}`
                  : `Complete sale · LKR ${money(due)}${pointsPay > 0 ? ' + points' : ''}`}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Points on a bill for the thermal slip: "Points used 20 (LKR 20.00) · Points earned 11". */
async function pointsFooter(documentId: string): Promise<string> {
  try {
    const p = await getDocumentPoints(documentId);
    if (!p) return '';
    return [
      p.spent ? `Points used ${p.spent} (LKR ${p.spentValue.toFixed(2)})` : '',
      p.earned ? `Points earned ${p.earned}` : '',
      p.restored ? `Points given back ${p.restored} (LKR ${p.paidValue.toFixed(2)})` : '',
      p.takenBack ? `Points taken back ${p.takenBack}` : '',
    ].filter(Boolean).join(' · ');
  } catch {
    return '';
  }
}
