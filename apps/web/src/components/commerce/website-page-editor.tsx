'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { checkPageSlug, slugFromTitle, type RichDoc } from '@bookone/commerce/src/rich-page';
import { deleteWebsiteOwnPage, saveWebsiteOwnPage, saveWebsitePolicyPage, uploadWebsiteImage } from '@/app/actions/websites';
import { RichTextEditor, type RichTextEditorHandle } from '@/components/commerce/rich-text-editor';
import { pushStatusToast } from '@/components/layout/status-toast';
import { askConfirm } from '@/components/ui/ask';
import { Badge, Button } from '@/components/ui/bookone-ui';
import { withFormPending } from '@/components/ui/form-busy';
import { FormBackLink } from '@/components/ui/form-shell';
import { SelectField } from '@/components/ui/select-field';
import { TextField } from '@/components/ui/text-field';

/**
 * One website page in the page editor (docs/TAX_ECOMMERCE_WEBSITES_DESIGN.md section 18): a policy (about, delivery, returns,
 * privacy, terms) or one of the website's own pages. A form screen: the page's text on the left, where it shows on the right,
 * Save at the bottom, always in view.
 */

export type PageEditorProps = {
  site: { id: string; displayName: string; host: string | null; status: 'draft' | 'live' | 'paused' | 'closed' };
  page:
    | { kind: 'policy'; key: string; title: string; required: boolean; help: string; doc: RichDoc }
    | { kind: 'own'; id: string | null; title: string; slug: string; status: 'draft' | 'published'; placement: 'menu' | 'footer' | 'both' | 'none'; doc: RichDoc };
  mediaBase: string;
  canWrite: boolean;
};

const PLACEMENTS = [
  { value: 'menu', label: 'Top menu' },
  { value: 'footer', label: 'Footer' },
  { value: 'both', label: 'Top menu and footer' },
  { value: 'none', label: 'Not linked' },
];

export function WebsitePageEditor({ site, page, mediaBase, canWrite }: PageEditorProps) {
  const router = useRouter();
  const editor = useRef<RichTextEditorHandle>(null);
  const [pending, start] = useTransition();
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const own = page.kind === 'own' ? page : null;
  const [title, setTitle] = useState(own?.title ?? '');
  const [slug, setSlug] = useState(own?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(Boolean(own?.id));
  const [status, setStatus] = useState(own?.status ?? 'published');
  const [placement, setPlacement] = useState<string>(own?.placement ?? 'footer');
  const locked = !canWrite || site.status === 'closed';
  const back = `/ecommerce/websites/${site.id}#pages`;
  const path = page.kind === 'policy' ? `/info/${page.key}` : `/pages/${slug || '…'}`;
  const slugCheck = own && slug ? checkPageSlug(slug) : null;

  const touch = () => setDirty(true);

  function save(e: React.FormEvent) {
    e.preventDefault();
    const doc = editor.current?.getDoc() ?? { v: 1 as const, blocks: [] };
    setError(null);
    setFields({});
    start(() => {
      void withFormPending(async () => {
        if (page.kind === 'policy') {
          const r = await saveWebsitePolicyPage(site.id, page.key, doc);
          if (!r.ok) {
            setError(r.error);
            setFields(r.fields ?? {});
            return;
          }
          setDirty(false);
          pushStatusToast({ kind: 'success', message: `${page.title} saved.` });
          router.refresh();
          return;
        }
        const r = await saveWebsiteOwnPage(site.id, page.id, { title, slug, status, placement, doc });
        if (!r.ok) {
          setError(r.error);
          setFields(r.fields ?? {});
          return;
        }
        setDirty(false);
        pushStatusToast({ kind: 'success', message: status === 'published' ? 'Page saved and published.' : 'Page saved as a draft.' });
        if (!page.id) router.replace(`/ecommerce/websites/${site.id}/pages/${r.pageId}`);
        else router.refresh();
      });
    });
  }

  async function remove() {
    if (page.kind !== 'own' || !page.id) return;
    const ok = await askConfirm({
      title: `Delete ${page.title}?`,
      message: `The page leaves the website and its menu and footer links go. The address /pages/${page.slug} can be used again. BookOne keeps a copy for history.`,
      confirmLabel: 'Delete page',
      tone: 'danger',
    });
    if (!ok) return;
    start(() => {
      void withFormPending(async () => {
        const r = await deleteWebsiteOwnPage(site.id, page.id!);
        if (!r.ok) return setError(r.error);
        pushStatusToast({ kind: 'success', message: 'Page deleted.' });
        router.push(back);
      });
    });
  }

  async function upload(file: File) {
    const fd = new FormData();
    fd.set('siteId', site.id);
    fd.set('image', file);
    const r = await uploadWebsiteImage(fd);
    return r.ok ? { ok: true as const, image: { id: r.id, url: r.url, width: r.width, height: r.height } } : { ok: false as const, error: r.error };
  }

  const heading = page.kind === 'policy' ? page.title : page.id ? page.title : 'New page';
  const sentence =
    page.kind === 'policy'
      ? `${page.help}${page.required ? ' Needed before the website is published.' : ''}`
      : 'A page of your own: write it here, choose its address and where it is linked, then save.';

  return (
    <form className="wpe" onSubmit={save} aria-label={heading} noValidate>
      <FormBackLink href={back} parent={site.displayName} />
      <header className="ux-head">
        <div className="ux-head-text">
          <h1 className="page-title">
            {heading}{' '}
            {own ? <Badge tone={own.id ? (own.status === 'published' ? 'success' : 'neutral') : 'info'}>{own.id ? (own.status === 'published' ? 'Published' : 'Draft') : 'Not saved yet'}</Badge> : null}
          </h1>
          <p>{sentence}</p>
        </div>
        {site.host && site.status === 'live' && (page.kind === 'policy' || own?.status === 'published') && (page.kind === 'policy' || own?.id) ? (
          <div className="ux-head-actions">
            <a className="button secondary" href={`https://${site.host}${path}`} target="_blank" rel="noopener noreferrer">
              View on the website
            </a>
          </div>
        ) : null}
      </header>

      {error ? (
        <div className="form-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="ux-split wpe-split">
        <div className="ux-main wpe-main">
          {own ? (
            <div className="wpe-fields">
              <TextField
                id="page-title"
                label="Title"
                value={title}
                maxLength={120}
                placeholder="e.g. Size guide"
                required
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (!slugTouched) setSlug(slugFromTitle(e.target.value));
                  touch();
                }}
                error={fields.title}
                disabled={locked}
              />
              <TextField
                id="page-slug"
                label="Address"
                value={slug}
                maxLength={60}
                placeholder="e.g. size-guide"
                required
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => {
                  setSlug(e.target.value.toLowerCase().replace(/\s+/g, '-'));
                  setSlugTouched(true);
                  touch();
                }}
                help={fields.slug ? undefined : slugCheck && !slugCheck.ok ? slugCheck.message : `${site.host ?? 'your website'}/pages/${slug || '…'}`}
                error={fields.slug}
                disabled={locked}
              />
            </div>
          ) : null}
          <RichTextEditor
            ref={editor}
            id="page-body"
            label="Page"
            initial={page.doc}
            imageUrl={(id) => `${mediaBase}/s_${id}/${id}.webp`}
            onDirty={touch}
            upload={locked ? undefined : upload}
            disabled={locked}
            error={fields.body ?? (page.kind === 'policy' ? fields[page.key] : undefined)}
            help="Headings, bold, lists, links, pictures and tables show on the website as here. Pasted text keeps its headings, lists and links; other styles are left out."
          />
        </div>
        <aside className="ux-guide wpe-side" aria-label="Where it shows">
          {own ? (
            <>
              <SelectField
                id="page-status"
                label="Status"
                value={status}
                onChange={(v) => {
                  setStatus(v === 'draft' ? 'draft' : 'published');
                  touch();
                }}
                options={[
                  { value: 'published', label: 'Published' },
                  { value: 'draft', label: 'Draft' },
                ]}
                help={status === 'draft' ? 'Customers cannot open a draft. A staff preview of a website that is not live shows it.' : 'Customers can open it once the website is live.'}
                error={fields.status}
                disabled={locked}
              />
              <SelectField
                id="page-placement"
                label="Link it in"
                value={placement}
                onChange={(v) => {
                  setPlacement(v);
                  touch();
                }}
                options={PLACEMENTS}
                help={placement === 'none' ? 'No link: share its address yourself.' : 'Pages are linked in the order of the Pages list.'}
                error={fields.placement}
                disabled={locked}
              />
            </>
          ) : (
            <dl className="wpe-facts">
              <div>
                <dt>Address</dt>
                <dd>{`${site.host ?? 'your website'}${path}`}</dd>
              </div>
              <div>
                <dt>Shown in</dt>
                <dd>The footer of every page, once written</dd>
              </div>
            </dl>
          )}
          <div className="wpe-tips">
            <strong>Tips</strong>
            <ul>
              <li>Start sections with a heading, so customers can scan the page.</li>
              <li>Select text and press Ctrl+K to add a link.</li>
              <li>Pictures are made web-sized when uploaded.</li>
            </ul>
          </div>
          {own?.id && !locked ? (
            <Button variant="ghost" type="button" onClick={() => void remove()} disabled={pending}>
              Delete page
            </Button>
          ) : null}
        </aside>
      </div>

      {locked ? null : (
        <div className="site-savebar wpe-savebar">
          <span className={`site-savebar-note${error ? ' is-error' : ''}`} role="status">
            {error ? `Not saved: ${error}` : dirty ? 'Unsaved changes' : page.kind === 'own' && !page.id ? 'Not saved yet' : 'All changes saved'}
          </span>
          <Link href={back} className="button secondary">
            Cancel
          </Link>
          <Button variant="primary" type="submit" disabled={pending} aria-busy={pending || undefined}>
            Save page
          </Button>
        </div>
      )}
    </form>
  );
}
