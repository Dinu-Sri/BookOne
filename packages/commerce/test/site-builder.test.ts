import { describe, expect, it } from 'vitest';
import { MemoryCommerceStore } from '../src/memory-store';
import { CommerceService } from '../src/service';
import {
  DEFAULT_TEMPLATE_ID,
  REQUIRED_PAGES,
  SITE_TEMPLATES,
  SRI_LANKA_DISTRICTS,
  defaultSettings,
  emptyDelivery,
  emptyPages,
  isSriLankanMobile,
  nextStatus,
  publishChecklist,
  siteTemplate,
  starterPages,
  switchTemplate,
  templateFields,
  validateDelivery,
  validatePages,
  validateSettings,
} from '../src/site-builder';
import { quoteOrder } from '../src/storefront-quote';
import type { PostingPort } from '../src/types';

/** Website rules behind E-commerce → Websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5.4, 8, 9; release R2b). */
const LOC = '44444444-4444-4444-4444-444444444444';

describe('template library', () => {
  it('has template 1, Mobile Shop, with a default for every field and unique keys', () => {
    const t = siteTemplate(DEFAULT_TEMPLATE_ID)!;
    expect(t.name).toBe('Mobile Shop');
    const keys = templateFields(t).map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const tpl of SITE_TEMPLATES) expect(validateSettings(tpl.id, defaultSettings(tpl))).toEqual({ ok: true, settings: defaultSettings(tpl) });
  });

  it('accepts good settings, fills what is missing and drops unknown keys', () => {
    const r = validateSettings('mobile-shop', { primaryColor: '#AA00FF', heroTitle: '  Phones delivered ', productsPerSection: '12', showFeatured: false, script: 'x' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.settings.primaryColor).toBe('#aa00ff');
    expect(r.settings.heroTitle).toBe('Phones delivered');
    expect(r.settings.productsPerSection).toBe(12);
    expect(r.settings.showFeatured).toBe(false);
    expect(r.settings.font).toBe('Inter');
    expect('script' in r.settings).toBe(false);
  });

  it('refuses bad colours, long text, markup, unknown fonts, numbers out of range and non-mobile WhatsApp numbers', () => {
    const r = validateSettings('mobile-shop', {
      primaryColor: 'blue',
      heroTitle: 'x'.repeat(81),
      heroSubtitle: '<script>alert(1)</script>',
      font: 'Comic Sans',
      productsPerSection: 50,
      whatsappNumber: '011 234 5678',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(['font', 'heroSubtitle', 'heroTitle', 'primaryColor', 'productsPerSection', 'whatsappNumber']);
    expect(validateSettings('no-such-template', {})).toEqual({ ok: false, errors: { templateId: 'Choose a template from the list.' } });
  });

  it('reads Sri Lankan mobile numbers in the usual ways', () => {
    for (const ok of ['0771234567', '077 123 4567', '+94771234567', '94 77 123 4567']) expect(isSriLankanMobile(ok), ok).toBe(true);
    for (const bad of ['0112345678', '07712345', '+44771234567', '']) expect(isSriLankanMobile(bad), bad).toBe(false);
  });

  it('switching template keeps the settings both share and resets the rest', () => {
    const current = { ...defaultSettings(siteTemplate('mobile-shop')!), primaryColor: '#123456', heroTitle: 'Hello' };
    expect(switchTemplate('mobile-shop', current)).toEqual(current);
    expect(switchTemplate('missing', current)).toBe(current);
  });
});

describe('pages and policies', () => {
  it('keeps the text, checks the contact details and refuses scripts', () => {
    const r = validatePages({ about: ' We sell phones ', delivery: 'Island-wide', contactPhone: '077 123 4567', contactEmail: 'hello@shop.lk', contactAddress: '12 Main St' });
    expect(r).toMatchObject({ ok: true, pages: { about: 'We sell phones', contactPhone: '0771234567', contactEmail: 'hello@shop.lk' } });
    const bad = validatePages({ terms: 'ok <script>x</script>', contactPhone: 'call me', contactEmail: 'nope', privacy: 'x'.repeat(20_001) });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(Object.keys(bad.errors).sort()).toEqual(['contactEmail', 'contactPhone', 'privacy', 'terms']);
  });

  it('gives starting text for every page, naming the brand and the payment methods', () => {
    const p = starterPages('Kandy Phones', { cod: true, bankTransfer: true });
    for (const k of ['about', 'delivery', 'returns', 'privacy', 'terms'] as const) expect(p[k].length).toBeGreaterThan(40);
    expect(p.about).toContain('Kandy Phones');
    expect(p.delivery).toContain('cash on delivery or bank transfer');
    expect(starterPages('X', { cod: false, bankTransfer: false }).delivery).toContain('the payment methods shown at checkout');
  });
});

describe('delivery and payment', () => {
  const good = {
    rules: [
      { id: 'courier', kind: 'free_above', label: 'Courier', fee: '400', freeFrom: '5,000' },
      { id: 'district', kind: 'by_district', label: 'By district', fees: { Colombo: '250', Gampaha: '', Kandy: 350 }, otherFee: '' },
      { id: 'pickup', kind: 'pickup', label: 'Collect in Kandy', locationId: LOC },
      { id: 'flat', kind: 'flat', label: 'Flat', fee: 0 },
    ],
    cod: '1',
    bankTransfer: false,
  };

  it('accepts each kind of rule and cleans the amounts', () => {
    const r = validateDelivery(good, [LOC]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.delivery.rules).toEqual([
      { id: 'courier', kind: 'free_above', label: 'Courier', fee: '400.00', freeFrom: '5000.00' },
      { id: 'district', kind: 'by_district', label: 'By district', fees: { Colombo: '250.00', Kandy: '350.00' }, otherFee: null },
      { id: 'pickup', kind: 'pickup', label: 'Collect in Kandy', locationId: LOC },
      { id: 'flat', kind: 'flat', label: 'Flat', fee: '0.00' },
    ]);
    expect([r.delivery.cod, r.delivery.bankTransfer]).toEqual([true, false]);
  });

  it('the stored rules price an order through the same quote the shop uses', () => {
    const r = validateDelivery(good, [LOC]);
    if (!r.ok) throw new Error('rules');
    const products = new Map([['p1', { id: 'p1', sku: 'P1', name: 'Phone', sellPrice: '1000.00', updatedAt: '2026-12-01T00:00:00Z' }]]);
    const q = quoteOrder({ currency: 'LKR', priceList: null, vat: { registered: true, ratePercent: 18 }, products, lines: [{ productId: 'p1', quantity: 1 }], rules: r.delivery.rules, delivery: { ruleId: 'district', district: 'Kandy' } });
    expect(q).toMatchObject({ ok: true, quote: { deliveryFee: '350.00', total: '1530.00' } });
  });

  it('refuses rules that would not work at checkout', () => {
    const r = validateDelivery(
      {
        rules: [
          { id: 'a', kind: 'flat', label: '', fee: '1' },
          { id: 'b', kind: 'free_above', label: 'Free', fee: '400', freeFrom: '0' },
          { id: 'c', kind: 'by_district', label: 'Districts', fees: { Atlantis: '100' }, otherFee: '' },
          { id: 'd', kind: 'by_district', label: 'Empty', fees: {}, otherFee: '' },
          { id: 'e', kind: 'pickup', label: 'Elsewhere', locationId: 'other' },
          { id: 'e', kind: 'flat', label: 'Duplicate', fee: '1' },
          { id: 'g', kind: 'drone', label: 'Drone' },
          { id: 'h', kind: 'flat', label: 'Cents', fee: '1.234' },
        ],
      },
      [LOC],
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors).toHaveLength(8);
    expect(validateDelivery({ rules: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, kind: 'flat', label: 'F', fee: '1' })) }, [])).toMatchObject({ ok: false });
  });

  it('knows the 25 districts of Sri Lanka', () => {
    expect(SRI_LANKA_DISTRICTS).toHaveLength(25);
    expect(new Set(SRI_LANKA_DISTRICTS).size).toBe(25);
  });
});

describe('status and publishing', () => {
  it('allows only the status changes of the design', () => {
    expect(nextStatus('draft', 'publish')).toBe('live');
    expect(nextStatus('live', 'pause')).toBe('paused');
    expect(nextStatus('paused', 'resume')).toBe('live');
    for (const s of ['draft', 'live', 'paused'] as const) expect(nextStatus(s, 'close')).toBe('closed');
    expect(nextStatus('closed', 'publish')).toBeNull();
    expect(nextStatus('closed', 'close')).toBeNull();
    expect(nextStatus('live', 'publish')).toBeNull();
    expect(nextStatus('draft', 'pause')).toBeNull();
  });

  const ready = () => ({
    productCount: 3,
    hasLocation: true,
    pages: { ...emptyPages(), delivery: 'd', returns: 'r', privacy: 'p', terms: 't', contactPhone: '0771234567' },
    delivery: { ...emptyDelivery(), rules: [{ id: 'f', kind: 'flat' as const, label: 'Flat', fee: '350.00' }] },
    brandBankDetails: null,
    shopsOpen: true,
  });

  it('is ready when every item is done', () => {
    expect(publishChecklist(ready()).ready).toBe(true);
    expect(publishChecklist(ready()).items.map((i) => i.key)).toEqual(['products', 'location', 'pages', 'contact', 'delivery', 'payment', 'open']);
  });

  it('names what is missing and where to fix it', () => {
    const c = publishChecklist({ ...ready(), productCount: 0, pages: { ...ready().pages, privacy: ' ', terms: '' }, delivery: { rules: [], cod: false, bankTransfer: true }, shopsOpen: false });
    expect(c.ready).toBe(false);
    const missing = c.items.filter((i) => !i.done);
    expect(missing.map((i) => i.key)).toEqual(['products', 'pages', 'delivery', 'bank', 'open']);
    expect(missing.find((i) => i.key === 'pages')!.fix).toBe('Write: Privacy, Terms of sale.');
    expect(REQUIRED_PAGES).toEqual(['delivery', 'returns', 'privacy', 'terms']);
  });
});

describe('BookOne website channels (R2b)', () => {
  const tenantId = '11111111-1111-1111-1111-111111111111';
  const operator = { tenantId, userId: '22222222-2222-2222-2222-222222222222', canWrite: true };
  const posting = {} as PostingPort;

  it('are not made from E-commerce → Channels', async () => {
    const service = new CommerceService(new MemoryCommerceStore(), 'pepper', posting);
    await expect(service.createConnection(operator, { name: 'Shop', kind: 'bookone_site', environment: 'live', locationId: LOC })).rejects.toThrow(/E-commerce → Websites/);
  });

  it('never get a Commerce API key', async () => {
    const store = new MemoryCommerceStore();
    const service = new CommerceService(store, 'pepper', posting);
    const c = await service.createConnection(operator, { name: 'Shop', kind: 'custom_website', environment: 'live', locationId: LOC });
    const row = (await store.getConnection(tenantId, c.id))!;
    await store.updateConnection({ ...row, kind: 'bookone_site' });
    await expect(service.issueCredential(operator, c.id)).rejects.toThrow(/needs no API key/);
  });
});
