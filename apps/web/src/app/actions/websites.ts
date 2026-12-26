'use server';

import { revalidatePath } from 'next/cache';
import { requireTenantContext } from '@bookone/auth';
import { db, withTenantContext } from '@bookone/db';
import {
  checkSiteName,
  MAX_SITE_PAGES,
  nextStatus,
  PAGE_KEYS,
  starterPages,
  textToDoc,
  validatePageDoc,
  validateSitePage,
  publishChecklist,
  siteHost,
  siteTemplate,
  switchTemplate,
  validateDelivery,
  validatePages,
  validateSettings,
  type FieldErrors,
  type SiteAction,
} from '@bookone/commerce';
import { getTenantInfo } from '@/app/actions/workspace';
import { jobCanWrite } from '@/lib/access';
import { userMessageForError } from '@/lib/coreguard-errors';
import { probeModuleWriteDetail } from '@/lib/module-access';
import { companyPackage } from '@/lib/reseller-work';
import { resolveCardIssue, saveCardSettings, type CardInput } from '@/lib/shop-cards';
import { addOwnDomain, checkOwnDomainNow, makeMainAddress, releaseOwnDomains, removeOwnDomain } from '@/lib/shop-domains';
import { previewLink, shopOrigin, storefrontApiEnabled } from '@/lib/storefront-api';
import {
  auditWebsite,
  countSitePages,
  getWebsite,
  insertSiteMedia,
  insertSitePage,
  moveSitePage,
  siteImageIds,
  sitePageSlugTaken,
  updateSitePage,
  voidSitePage,
  insertWebsite,
  lockWebsite,
  siteNameTaken,
  storefrontBaseDomain,
  storefrontShopsOpen,
  updateWebsiteDelivery,
  updateWebsiteDesign,
  updateWebsitePages,
  updateWebsiteStatus,
  websiteBrandChoices,
} from '@/lib/storefront-sites';

/**
 * E-commerce → Websites (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md sections 5, 8, 9; release R2b). Every screen and action uses the
 * one Commerce API permission, like the rest of E-commerce. A website moves no money or stock by itself; G25 checks each write.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; fields?: FieldErrors; problems?: string[] };

const NO_WRITE = 'Your job can view websites but not change them. Ask the owner for Commerce API write access.';

async function websiteUser(need: 'read' | 'write') {
  const user = await requireTenantContext();
  const tenant = await getTenantInfo();
  const level = tenant.accessByLabel?.['Commerce API'] ?? 'none';
  if (level === 'none') throw new Error('Your job cannot open E-commerce.');
  if (tenant.modules?.ecommerce === false) throw new Error('E-commerce is switched off for this company.');
  if (need === 'write') {
    if (!jobCanWrite(tenant, 'Commerce API')) throw new Error(NO_WRITE);
    const inventory = await probeModuleWriteDetail('inventory');
    if (inventory.reason === 'module_off' || inventory.reason === 'tier') {
      throw new Error('A website sells stock, so it needs Inventory, which is not part of this company’s plan.');
    }
  }
  return user;
}

function refresh(id?: string) {
  revalidatePath('/ecommerce', 'layout');
  if (id) revalidatePath(`/ecommerce/websites/${id}`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type NameCheck = { ok: true; name: string; host: string } | { ok: false; message: string };

/** The live check under the website name field: shape, reserved names, then names other companies have. */
export async function checkWebsiteName(typed: string): Promise<NameCheck> {
  try {
    await websiteUser('read');
    const shape = checkSiteName(typed);
    if (!shape.ok) return { ok: false, message: shape.message };
    if (await siteNameTaken(shape.name)) return { ok: false, message: `${shape.name} is taken. Try another name, for example with your town.` };
    return { ok: true, name: shape.name, host: siteHost(shape.name, storefrontBaseDomain()) };
  } catch (e) {
    return { ok: false, message: userMessageForError(e, 'Could not check the name. Try again.') };
  }
}

export async function createWebsite(input: { brandId: string; templateId: string; siteName: string; locationId: string }): Promise<Result<{ id: string; host: string }>> {
  try {
    const user = await websiteUser('write');
    const fields: FieldErrors = {};
    if (!UUID.test(input.brandId)) fields.brandId = 'Choose the brand this website sells for.';
    if (!siteTemplate(input.templateId)) fields.templateId = 'Choose a template.';
    const name = checkSiteName(input.siteName);
    if (!name.ok) fields.siteName = name.message;
    if (!UUID.test(input.locationId)) fields.locationId = 'Choose the location orders take stock from.';
    if (Object.keys(fields).length) return { ok: false, error: 'Check the marked fields.', fields };
    const siteName = (name as { name: string }).name;

    // A reseller's client has the websites its reseller pays for: one, and each it added (migration 114).
    const pack = await companyPackage(user.tenantId);
    if (pack?.manages && pack.websites.open >= pack.websites.slots) {
      return { ok: false, error: `Your package has ${pack.websites.slots === 1 ? 'one website' : `${pack.websites.slots} websites`}. Ask ${pack.reseller} to add another.` };
    }

    return await withTenantContext(user.tenantId, () =>
      db().transaction(async (): Promise<Result<{ id: string; host: string }>> => {
        const brand = (await websiteBrandChoices(user.tenantId)).find((b) => b.id === input.brandId);
        if (!brand) return { ok: false, error: 'That brand was not found. Choose another.', fields: { brandId: 'Choose a brand from the list.' } };
        if (brand.openSite) return { ok: false, error: `${brand.name} already has a website (${brand.openSite}). Close it first to make another.`, fields: { brandId: 'This brand already has a website.' } };
        if (!brand.locations.some((l) => l.id === input.locationId)) {
          return { ok: false, error: `Choose a location of ${brand.name}.`, fields: { locationId: `Choose a location of ${brand.name}.` } };
        }
        if (await siteNameTaken(siteName)) return { ok: false, error: `${siteName} is taken.`, fields: { siteName: `${siteName} is taken. Try another name.` } };
        const made = await insertWebsite(user.tenantId, user.id, { brandId: brand.id, templateId: input.templateId, siteName, displayName: brand.name, locationId: input.locationId });
        await auditWebsite(user.tenantId, user.id, made.id, 'INSERT', { brandId: brand.id, siteName, templateId: input.templateId, locationId: input.locationId }, `Website ${made.host} made as a draft`);
        return { ok: true, ...made };
      }),
    ).then((r) => {
      if (r.ok) refresh(r.id);
      return r;
    });
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not make the website.') };
  }
}

async function onSite<T extends object>(id: string, note: string, fn: (ctx: { tenantId: string; userId: string; site: NonNullable<Awaited<ReturnType<typeof lockWebsite>>> }) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    if (!UUID.test(id)) return { ok: false, error: 'That website was not found.' };
    const user = await websiteUser('write');
    const r = await withTenantContext(user.tenantId, () =>
      db().transaction(async (): Promise<Result<T>> => {
        const site = await lockWebsite(user.tenantId, id);
        if (!site) return { ok: false, error: 'That website was not found.' };
        if (site.status === 'closed') return { ok: false, error: 'This website is closed. Make a new one to sell online again.' };
        return fn({ tenantId: user.tenantId, userId: user.id, site });
      }),
    );
    if (r.ok) refresh(id);
    return r;
  } catch (e) {
    return { ok: false, error: userMessageForError(e, `Could not ${note}.`) };
  }
}

export async function saveWebsiteDesign(id: string, input: { templateId: string; displayName: string; settings: Record<string, unknown> }) {
  return onSite<object>(id, 'save the design', async ({ tenantId, userId, site }) => {
    const displayName = input.displayName.trim();
    if (!displayName || displayName.length > 120 || /[<>]/.test(displayName)) {
      return { ok: false, error: 'Check the marked fields.', fields: { displayName: 'A shop name of 1 to 120 characters.' } };
    }
    const settings = input.templateId === site.templateId ? input.settings : switchTemplate(input.templateId, input.settings as Record<string, string | number | boolean>);
    const checked = validateSettings(input.templateId, settings);
    if (!checked.ok) return { ok: false, error: 'Check the marked fields.', fields: checked.errors };
    // A photo setting names a picture uploaded to this website (design section 18).
    const images = await siteImageIds(tenantId, id);
    const foreign = Object.entries(checked.settings).find(([k, v]) => /image$/i.test(k) && typeof v === 'string' && v && !images.has(v));
    if (foreign) return { ok: false, error: 'Check the marked fields.', fields: { [foreign[0]]: 'Upload the photo again.' } };
    await updateWebsiteDesign(id, input.templateId, displayName, checked.settings);
    await auditWebsite(tenantId, userId, id, 'UPDATE', { templateId: input.templateId, displayName, settings: checked.settings }, 'Website design saved');
    return { ok: true };
  });
}

/**
 * Saves the policies and contact details. What is not sent is kept; a policy's document (design section 18) is kept unless a
 * new one is sent, and its text is written from the document.
 */
export async function saveWebsitePages(id: string, input: Record<string, unknown>) {
  return onSite<object>(id, 'save the pages', async ({ tenantId, userId }) => {
    const current = await getWebsite(tenantId, id);
    if (!current) return { ok: false, error: 'That website was not found.' };
    const docs = { ...(current.pages.docs ?? {}), ...((input.docs as Record<string, unknown> | undefined) ?? {}) };
    const checked = validatePages({ ...current.pages, ...input, docs }, { imageIds: await siteImageIds(tenantId, id) });
    if (!checked.ok) return { ok: false, error: 'Check the marked fields.', fields: checked.errors };
    await updateWebsitePages(id, checked.pages);
    await auditWebsite(tenantId, userId, id, 'UPDATE', { pages: Object.keys(checked.pages) }, 'Website pages saved');
    return { ok: true };
  });
}

export async function saveWebsiteDelivery(
  id: string,
  input: { rules: unknown; cod: boolean; bankTransfer: boolean; postOn?: string; holdHours?: number; locationId: string },
) {
  return onSite<object>(id, 'save delivery and payment', async ({ tenantId, userId, site }) => {
    const detail = await getWebsite(tenantId, id);
    const locations = (detail?.brandLocations ?? []).map((l) => l.id);
    if (!locations.includes(input.locationId)) return { ok: false, error: `Choose a location of ${detail?.brand.name ?? 'the brand'} for stock.`, fields: { locationId: 'Choose a location of this brand.' } };
    const checked = validateDelivery(input, locations);
    if (!checked.ok) return { ok: false, error: checked.errors[0] ?? 'Check the delivery choices.', problems: checked.errors };
    await updateWebsiteDelivery(id, site.connectionId, checked.delivery, input.locationId);
    await auditWebsite(tenantId, userId, id, 'UPDATE', { delivery: checked.delivery, locationId: input.locationId }, 'Website delivery and payment saved');
    return { ok: true };
  });
}

/** The contact details shown in the shop's footer and on the contact page. */
export async function saveWebsiteContact(id: string, input: { contactPhone: string; contactEmail: string; contactAddress: string }) {
  return saveWebsitePages(id, { contactPhone: input.contactPhone, contactEmail: input.contactEmail, contactAddress: input.contactAddress });
}

/** One policy page from the page editor: its document, from which its text is written. */
export async function saveWebsitePolicyPage(id: string, key: string, doc: unknown) {
  if (!(PAGE_KEYS as readonly string[]).includes(key)) return { ok: false as const, error: 'That page was not found.' };
  return saveWebsitePages(id, { docs: { [key]: doc } });
}

/** Fills the empty policies with BookOne's starting text, to read and change (it is not legal advice). */
export async function fillWebsiteStarterPages(id: string): Promise<Result<{ filled: number }>> {
  const r = await onSite<{ filled: number }>(id, 'fill the pages', async ({ tenantId, userId }) => {
    const site = await getWebsite(tenantId, id);
    if (!site) return { ok: false, error: 'That website was not found.' };
    const starter = starterPages(site.brand.name, { cod: site.delivery.cod, bankTransfer: site.delivery.bankTransfer });
    const empty = PAGE_KEYS.filter((k) => !site.pages[k].trim());
    if (!empty.length) return { ok: true, filled: 0 };
    const docs = { ...(site.pages.docs ?? {}) };
    for (const k of empty) docs[k] = textToDoc(starter[k]);
    const checked = validatePages({ ...site.pages, docs }, { imageIds: null });
    if (!checked.ok) return { ok: false, error: 'Could not fill the pages.', fields: checked.errors };
    await updateWebsitePages(id, checked.pages);
    await auditWebsite(tenantId, userId, id, 'UPDATE', { filled: empty }, 'Website pages filled with starting text');
    return { ok: true, filled: empty.length };
  });
  return r;
}

export type OwnPageInput = { title: string; slug: string; status: string; placement: string; doc: unknown };

/** Makes (pageId null) or saves one of the website's own pages (migration 100). */
export async function saveWebsiteOwnPage(id: string, pageId: string | null, input: OwnPageInput): Promise<Result<{ pageId: string }>> {
  if (pageId !== null && !UUID.test(pageId)) return { ok: false, error: 'That page was not found.' };
  return onSite<{ pageId: string }>(id, 'save the page', async ({ tenantId, userId }) => {
    const fields = validateSitePage(input);
    const doc = validatePageDoc(input.doc, { imageIds: await siteImageIds(tenantId, id) });
    if (!fields.ok) return { ok: false, error: 'Check the marked fields.', fields: fields.errors };
    if (!doc.ok) return { ok: false, error: doc.error, fields: { body: doc.error } };
    const page = fields.page;
    if (await sitePageSlugTaken(id, page.slug, pageId)) {
      return { ok: false, error: 'Check the marked fields.', fields: { slug: `Another page of this website has the address ${page.slug}.` } };
    }
    if (pageId === null) {
      if ((await countSitePages(id)) >= MAX_SITE_PAGES) return { ok: false, error: `A website has at most ${MAX_SITE_PAGES} own pages. Delete one first.` };
      const made = await insertSitePage(tenantId, id, userId, page, doc.doc);
      await auditWebsite(tenantId, userId, id, 'UPDATE', { page: made, slug: page.slug, status: page.status }, `Website page "${page.title}" made`);
      return { ok: true, pageId: made };
    }
    if (!(await updateSitePage(id, pageId, userId, page, doc.doc))) return { ok: false, error: 'That page was not found. It may have been deleted.' };
    await auditWebsite(tenantId, userId, id, 'UPDATE', { page: pageId, slug: page.slug, status: page.status }, `Website page "${page.title}" saved`);
    return { ok: true, pageId };
  });
}

export async function deleteWebsiteOwnPage(id: string, pageId: string): Promise<Result> {
  if (!UUID.test(pageId)) return { ok: false, error: 'That page was not found.' };
  return onSite<object>(id, 'delete the page', async ({ tenantId, userId }) => {
    if (!(await voidSitePage(id, pageId, userId))) return { ok: false, error: 'That page was not found. It may have been deleted already.' };
    await auditWebsite(tenantId, userId, id, 'UPDATE', { page: pageId, deleted: true }, 'Website page deleted');
    return { ok: true };
  });
}

export async function moveWebsiteOwnPage(id: string, pageId: string, direction: 'up' | 'down'): Promise<Result> {
  if (!UUID.test(pageId) || (direction !== 'up' && direction !== 'down')) return { ok: false, error: 'That page was not found.' };
  return onSite<object>(id, 'move the page', async () => {
    await moveSitePage(id, pageId, direction);
    return { ok: true };
  });
}

/**
 * Uploads a picture for the website's pages or home page (design section 18), stored as WebP and recorded in
 * storefront_media. Returns its id and the address the editor shows it at.
 */
export async function uploadWebsiteImage(formData: FormData): Promise<Result<{ id: string; url: string; width: number; height: number }>> {
  const id = String(formData.get('siteId') ?? '');
  const file = formData.get('image');
  if (!UUID.test(id)) return { ok: false, error: 'That website was not found.' };
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: 'Choose a picture.' };
  let saved: { storageKey: string; width: number; height: number };
  try {
    const user = await websiteUser('write');
    const { saveWebsiteImage } = await import('@/lib/product-image');
    saved = await saveWebsiteImage({ tenantId: user.tenantId, siteId: id, file, square: formData.get('shape') === 'square' });
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not upload the picture. Use a JPG, PNG or WebP of up to 12 MB.') };
  }
  return onSite(id, 'upload the picture', async ({ tenantId, userId }) => {
    const mediaId = await insertSiteMedia(tenantId, id, userId, saved);
    return { ok: true, id: mediaId, url: `/api/commerce/media/${tenantId}/s_${mediaId}/${mediaId}.webp`, width: saved.width, height: saved.height };
  });
}

/** One change of an open website outside one long transaction: Cloudflare or a new account is waited for in between. */
async function withSite<T extends object>(id: string, failed: string, fn: (ctx: { tenantId: string; userId: string; site: NonNullable<Awaited<ReturnType<typeof getWebsite>>> }) => Promise<{ note: string; values: unknown; out: T }>): Promise<Result<T>> {
  try {
    if (!UUID.test(id)) return { ok: false, error: 'That website was not found.' };
    const user = await websiteUser('write');
    const out = await withTenantContext(user.tenantId, async () => {
      const site = await getWebsite(user.tenantId, id);
      if (!site) throw new Error('That website was not found.');
      if (site.status === 'closed') throw new Error('This website is closed. Make a new one to sell online again.');
      const r = await fn({ tenantId: user.tenantId, userId: user.id, site });
      await auditWebsite(user.tenantId, user.id, id, 'UPDATE', r.values, r.note);
      return r.out;
    });
    refresh(id);
    return { ok: true, ...out };
  } catch (e) {
    return { ok: false, error: userMessageForError(e, failed) };
  }
}

/** The brand's own web address (design 5.2, release R3). */
export async function addWebsiteDomain(id: string, typed: string): Promise<Result<{ host: string }>> {
  return withSite(id, 'Could not add the address.', async ({ tenantId }) => {
    const out = await addOwnDomain(tenantId, id, String(typed).slice(0, 300));
    return { note: `Own address ${out.host} added`, values: out, out };
  });
}

export async function websiteDomainAction(id: string, hostId: string, action: 'check' | 'main' | 'remove'): Promise<Result<{ message: string }>> {
  if (!UUID.test(hostId)) return { ok: false, error: 'This address was not found.' };
  return withSite(id, 'Could not change the address.', async () => {
    if (action === 'check') {
      const s = await checkOwnDomainNow(id, hostId);
      return { note: 'Own address checked', values: { hostId, state: s.state }, out: { message: s.state === 'active' ? 'The address works.' : (s.reason ?? 'Still waiting.') } };
    }
    if (action === 'main') {
      const host = await makeMainAddress(id, hostId);
      return { note: `${host} made the main address`, values: { hostId }, out: { message: `${host} is the main address now. The other addresses lead to it.` } };
    }
    const host = await removeOwnDomain(id, hostId);
    return { note: `Own address ${host} removed`, values: { hostId }, out: { message: `${host} removed.` } };
  });
}

/** Card payments on the website through the brand's own PayHere account (design 5.6, release R4). The secret is stored encrypted and never sent back. */
export async function saveWebsiteCards(id: string, input: CardInput): Promise<Result<{ channelId: string }>> {
  return withSite(id, 'Could not save card payments.', async ({ tenantId, userId, site }) => {
    const clean: CardInput = { enabled: input.enabled === true, merchantId: String(input.merchantId ?? ''), secret: String(input.secret ?? ''), sandbox: input.sandbox !== false, channelId: String(input.channelId ?? '') };
    const channelId = await saveCardSettings({ tenantId, userId }, { id, connectionId: site.connection.id }, clean);
    return { note: `Card payments ${clean.enabled ? 'on' : 'off'}${clean.sandbox ? ' (test mode)' : ''}`, values: { enabled: clean.enabled, sandbox: clean.sandbox, merchantId: clean.merchantId, secretChanged: Boolean(clean.secret) }, out: { channelId } };
  });
}

/** Staff gave the money back in PayHere, or recorded the chargeback. */
export async function resolveWebsitePayment(id: string, paymentId: string, note: string): Promise<Result> {
  if (!UUID.test(paymentId)) return { ok: false, error: 'This payment was not found.' };
  return withSite(id, 'Could not mark the payment.', async ({ userId }) => {
    await resolveCardIssue(userId, id, paymentId, String(note ?? ''));
    return { note: 'Card payment marked done', values: { paymentId, note: String(note ?? '').slice(0, 200) }, out: {} };
  });
}

const ACTION_WORDS: Record<SiteAction, string> = { publish: 'published', pause: 'paused', resume: 'opened again', close: 'closed' };

export async function changeWebsiteStatus(id: string, action: SiteAction): Promise<Result<{ status: string }>> {
  return onSite<{ status: string }>(id, 'change the website', async ({ tenantId, userId, site }) => {
    const to = nextStatus(site.status, action);
    if (!to) return { ok: false, error: `A ${site.status} website cannot be ${ACTION_WORDS[action]}.` };
    if (action === 'publish' || action === 'resume') {
      const detail = await getWebsite(tenantId, id);
      if (!detail) return { ok: false, error: 'That website was not found.' };
      const check = publishChecklist({
        productCount: detail.products,
        hasLocation: Boolean(detail.connection.locationId),
        pages: detail.pages,
        delivery: detail.delivery,
        brandBankDetails: detail.brand.bankDetails,
        shopsOpen: storefrontShopsOpen(),
      });
      if (!check.ready) {
        const missing = check.items.filter((i) => !i.done);
        return { ok: false, error: `Not ready yet: ${missing.map((i) => i.label.toLowerCase()).join('; ')}.`, problems: missing.map((i) => i.fix) };
      }
    }
    if (to === 'closed') await releaseOwnDomains(id);
    await updateWebsiteStatus(id, site.connectionId, to);
    await auditWebsite(tenantId, userId, id, 'UPDATE', { from: site.status, to }, `Website ${ACTION_WORDS[action]}`);
    return { ok: true, status: to };
  });
}

/**
 * "Open preview" (R2d, design section 8): a link to the website at its own address with a token good for a few hours, so
 * staff see a draft as customers will. It can read but not order. Read access is enough; nothing is written.
 */
export async function websitePreviewLink(id: string): Promise<Result<{ url: string }>> {
  try {
    if (!UUID.test(id)) return { ok: false, error: 'That website was not found.' };
    const user = await websiteUser('read');
    if (!storefrontApiEnabled()) return { ok: false, error: 'Previews open once the BookOne shop service runs on this server.' };
    return await withTenantContext(user.tenantId, async (): Promise<Result<{ url: string }>> => {
      const site = await getWebsite(user.tenantId, id);
      if (!site) return { ok: false, error: 'That website was not found.' };
      if (site.status === 'closed') return { ok: false, error: 'This website is closed.' };
      const host = site.hosts.find((h) => h.primary && h.status !== 'removed')?.host ?? site.hosts.find((h) => h.status !== 'removed')?.host;
      if (!host) return { ok: false, error: 'This website has no address.' };
      return { ok: true, url: site.status === 'live' ? `${shopOrigin(host)}/` : previewLink({ tenantId: user.tenantId, siteId: id, host }) };
    });
  } catch (e) {
    return { ok: false, error: userMessageForError(e, 'Could not open the preview.') };
  }
}
