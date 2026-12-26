'use client';

import { Bell, BookOpen, CalendarDays, Check, ChevronDown, Handshake, LifeBuoy, LogOut, PanelLeftClose, PanelLeftOpen, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Suspense, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BrandLockup, Button } from '@/components/ui/bookone-ui';
import { bookoneAppVersion, bookoneBuildId, bookoneVersionLabel } from '@/lib/build-id';
import { SCREEN_STANDARD, standardNote, type AccountingStandard } from '@bookone/accounting';
import { StandardChip } from '@/components/layout/standard-chip';
import { PeriodSelector } from '@/components/layout/period-selector';
import { AiButton } from '@/components/ai/ai-button';
import { AI_EVENT, currentAiOpen, type AiPanelMessage } from '@/components/ai/ai-signal';
import { StatusToast } from '@/components/layout/status-toast';
import { signOutCurrentUser } from '@/app/actions/auth-session';
import { normalizeModules, type TenantModules } from '@/lib/platform-modules';
import {
  hasReadOnlyAdvancedModules,
  homePathForEntity,
  needsOnboarding,
  parseEntityKind,
  usesPersonalShell,
} from '@/lib/entity-kind';
import { EmergencyBanner } from '@/components/support/emergency-banner';
import { WorkspaceSwitcher } from '@/components/layout/workspace-switcher';
import { ListSuiteNav, NavIconHint } from '@/components/layout/sidebar-nav';
import { DepartmentsProvider } from '@/components/module/department-field';
import type { DepartmentChoices } from '@/lib/department-words';
import { COMPANY_TAB_LABELS, CompanyTabs } from '@/components/layout/company-tabs';
import { CASHBOOK_NAV_ITEM, NAV_SUITES, type NavItem } from '@/lib/nav-suites';
import { filterVisibleSuites, suiteIdForActiveLabel } from '@/lib/nav-visibility';
import { accessReasonLabel } from '@/lib/access-state';
import { daysUntil } from '@/lib/billing-words';

export type { NavItem };

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function DateQuickAccess() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), 1);
  });
  const today = useMemo(() => new Date(), []);
  const days = useMemo(() => {
    const first = new Date(view.getFullYear(), view.getMonth(), 1);
    const startOffset = first.getDay();
    const totalDays = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    return Array.from({ length: startOffset + totalDays }, (_, index) => {
      if (index < startOffset) return null;
      return new Date(view.getFullYear(), view.getMonth(), index - startOffset + 1);
    });
  }, [view]);
  // Colombo time on both renders: the server runs in UTC and showed yesterday until 05:30 (React #418).
  const label = today.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' });
  const monthLabel = view.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="date-quick">
      <button className="date-trigger" type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <CalendarDays size={16} />
        <span>{label}</span>
        <ChevronDown className="select-chevron" size={15} aria-hidden />
      </button>
      {open ? (
        <div className="date-menu">
          <div className="date-menu-head date-menu-nav">
            <button
              type="button"
              className="date-nav-btn"
              aria-label="Previous month"
              onClick={() => setView((v) => new Date(v.getFullYear(), v.getMonth() - 1, 1))}
            >
              ‹
            </button>
            <strong>{monthLabel}</strong>
            <button
              type="button"
              className="date-nav-btn"
              aria-label="Next month"
              onClick={() => setView((v) => new Date(v.getFullYear(), v.getMonth() + 1, 1))}
            >
              ›
            </button>
          </div>
          <div className="date-grid date-weekdays">
            {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>
          <div className="date-grid">
            {days.map((day, index) =>
              day ? (
                <button
                  className={sameDay(day, today) ? 'today' : ''}
                  type="button"
                  key={day.toISOString()}
                  onClick={() => setOpen(false)}
                >
                  {day.getDate()}
                  {sameDay(day, today) ? <Check size={11} /> : null}
                </button>
              ) : (
                <span key={`blank-${index}`} />
              ),
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface TenantLite {
  id: string;
  name: string;
  slug: string;
  plan: string;
  userEmail?: string;
  userName?: string;
  userFirstName?: string;
  userRole?: string;
  jobTitle?: string;
  status?: string;
  modules?: TenantModules;
  /** personal | sole_prop | company | pending */
  entityKind?: string;
  capabilityTier?: string | null;
  platformRole?: 'super_admin' | 'user';
  jobSlug?: string | null;
  accessByLabel?: Record<string, 'none' | 'read' | 'write'>;
  /** First screen this job can open; used when a typed URL is denied. */
  landingHref?: string;
  agentBridgeEnabled?: boolean;
  /** Show the header's AI button (see TenantInfo.aiAssistant). */
  aiAssistant?: boolean;
  timezone?: string;
  baseCurrency?: string;
  /** The accounting standard the company chose; screens that follow one say so in the header. */
  accountingStandard?: AccountingStandard;
  /** The access gate (PARTNER_PROGRAMME_DESIGN.md 6.10). */
  accessState?: 'full' | 'read_only' | 'suspended';
  accessReason?: string | null;
  accessNote?: string | null;
  accessSource?: 'company' | 'subscription' | null;
  /** A partner's person in the company through an access grant (PARTNER_PROGRAMME_DESIGN.md 8.3). */
  externalAccess?: { partnerName: string; job: string; endsAt: string } | null;
  /** The company this person was in, when that access has ended. */
  accessEndedName?: string | null;
  /** BookOne opened the books in an emergency and this owner or admin has not said they saw it (design 8.6). */
  emergencyNotices?: { id: string; at: string; endsAt: string; reason: string }[];
  /** BookOne subscription (P0b): its status and, for a trial, when it ends. */
  subscriptionStatus?: string | null;
  trialEndsAt?: string | null;
  /** The Department field of the forms, while the company tracks departments. */
  departments?: DepartmentChoices | null;
}

/** A note as a sentence: operators may leave off the full stop. */
const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** The last week of a free trial: how long is left, and where to see the subscription. Owners and admins only. */
function TrialNotice({ tenant }: { tenant: TenantLite }) {
  if (tenant.accessState && tenant.accessState !== 'full') return null;
  if (tenant.subscriptionStatus !== 'trial' || !tenant.trialEndsAt) return null;
  if (tenant.userRole !== 'owner' && tenant.userRole !== 'admin') return null;
  const left = daysUntil(tenant.trialEndsAt);
  if (left === null || left > 7) return null;
  return (
    <div className="access-banner is-info" role="status">
      <strong>{left <= 1 ? 'Your free trial ends today.' : `Your free trial ends in ${left} days.`}</strong>{' '}
      <span>After that the company becomes read-only until it subscribes. Nothing is deleted. </span>
      <Link href="/company/subscription">Subscription</Link>
    </div>
  );
}

const longDate = (value: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Colombo' }).format(new Date(value));

/**
 * A partner's person in the company's books (design 8.3): always shown, never dismissed. Or, once, that the access to
 * the company this person was in has ended and it is back in its own company.
 */
function ExternalAccessBanner({ tenant }: { tenant: TenantLite }) {
  if (tenant.externalAccess) {
    const a = tenant.externalAccess;
    return (
      <div className="access-banner is-external" role="status">
        <strong>
          You are in {tenant.name}&apos;s books as {a.partnerName}.
        </strong>{' '}
        <span>
          Access: {a.job}, until {longDate(a.endsAt)}. Everything you do is recorded.
        </span>
      </div>
    );
  }
  if (tenant.accessEndedName) {
    return (
      <div className="access-banner is-info" role="status">
        <strong>Your access to {tenant.accessEndedName} has ended.</strong> <span>You are back in your own company.</span>
      </div>
    );
  }
  return null;
}

/** Get help: a ticket to the support partner or BookOne; the screen it was opened from goes with it. */
function HelpLink() {
  const pathname = usePathname();
  const from = pathname.startsWith('/help') ? '' : `?from=${encodeURIComponent(pathname)}`;
  return (
    <Link className="sidebar-docs" href={`/help${from}`} aria-label="Get help">
      <NavIconHint label="Get help" hint="Ask your support partner or BookOne, and see your tickets.">
        <LifeBuoy size={16} aria-hidden />
      </NavIconHint>
    </Link>
  );
}

/** Shown on every screen while the company is read-only: why, what still works, and the way out. */
function AccessBanner({ tenant }: { tenant: TenantLite }) {
  if (!tenant.accessState || tenant.accessState === 'full') return null;
  const why = accessReasonLabel(tenant.accessReason);
  const suspended = tenant.accessState === 'suspended';
  const fromSubscription = tenant.accessSource === 'subscription';
  return (
    <div className="access-banner" role="status">
      <strong>
        This company is {suspended ? 'suspended' : 'read-only'}
        {why ? ` · ${why}` : ''}.
      </strong>{' '}
      <span>
        {suspended
          ? 'Its people cannot open the books; you see this because you work for BookOne. '
          : 'You can see, print and export everything, but nothing can be changed. '}
        {tenant.accessNote && tenant.accessReason !== 'trial_ended' ? `${sentence(tenant.accessNote)} ` : ''}
        {suspended
          ? ''
          : tenant.accessReason === 'trial_ended'
            ? 'Choose a plan in Subscription and pay the invoice; everything comes back as it was.'
            : tenant.accessReason === 'billing'
              ? 'Pay the open BookOne invoice (Subscription) to make it active again.'
              : 'Contact BookOne support to make it active again.'}
      </span>
      {fromSubscription && (tenant.userRole === 'owner' || tenant.userRole === 'admin') ? (
        <>
          {' '}
          <Link href="/company/subscription">Subscription</Link>
        </>
      ) : null}
      {tenant.userRole === 'owner' ? (
        <>
          {fromSubscription ? ' · ' : ' '}
          <Link href="/company/backup">Download a backup</Link>
        </>
      ) : null}
    </div>
  );
}

export interface PeriodLite {
  selected: string | null; // YYYY-MM or null for all time
  available: string[];   // YYYY-MM[]
}

export function BookOneShell({
  children,
  active = 'Simple Entry',
  tenant,
  period,
}: {
  children: ReactNode;
  active?: string;
  tenant?: TenantLite;
  period?: PeriodLite;
}) {
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // While the AI panel is docked on a screen under 1500 px, fold the menu so the page keeps its room; unfold it when the
  // panel closes, unless the person folded it themselves.
  useEffect(() => {
    let foldedForAi = false;
    const narrow = () => window.innerWidth >= 1100 && window.innerWidth < 1500;
    if (currentAiOpen() && narrow()) {
      foldedForAi = true;
      setSidebarOpen(false);
    }
    const onAi = (e: Event) => {
      const m = (e as CustomEvent<AiPanelMessage>).detail;
      if (m.action !== 'state') return;
      if (m.open && narrow()) {
        setSidebarOpen((open) => {
          if (open) foldedForAi = true;
          return false;
        });
      } else if (!m.open && foldedForAi) {
        foldedForAi = false;
        setSidebarOpen(true);
      }
    };
    window.addEventListener(AI_EVENT, onAi);
    return () => window.removeEventListener(AI_EVENT, onAi);
  }, []);
  const isSuperAdmin = tenant?.platformRole === 'super_admin' || tenant?.userRole === 'super_admin';

  // Personal-only workspaces stay in cashbook (unless super admin / Control Room).
  // Sole lite may enter ERP to view history after a downgrade (read-only advanced modules).
  useEffect(() => {
    if (!tenant?.entityKind) return;
    if (isSuperAdmin) return;
    const kind = parseEntityKind(tenant.entityKind);
    if (needsOnboarding(kind)) {
      router.replace('/onboarding');
      return;
    }
    if (kind === 'personal') {
      router.replace(homePathForEntity(kind, tenant.capabilityTier));
    }
  }, [tenant?.entityKind, tenant?.capabilityTier, router, isSuperAdmin]);

  useEffect(() => {
    if (!tenant?.accessByLabel || !active || isSuperAdmin) return;
    if (active === 'Documentation' || active === 'Control Room') return;
    // An owner can take Services out of the menu; its orders stay open, and its pages check who may see them.
    if (active === 'Find a service' || active === 'Service orders') return;
    if (tenant.accessByLabel[active] === 'none') {
      const dest = tenant.landingHref || '/';
      if (dest === '/' && active === 'Simple Entry') return;
      router.replace(`${dest}?denied=1`);
    }
  }, [tenant?.accessByLabel, active, isSuperAdmin, router]);

  const modules = useMemo(
    () => normalizeModules(tenant?.modules, tenant?.plan ?? 'starter'),
    [tenant?.modules, tenant?.plan],
  );
  const entityKind = tenant?.entityKind ? parseEntityKind(tenant.entityKind) : null;
  const soleNeedsCashbook = entityKind != null && usesPersonalShell(entityKind);
  const readOnlyAdvanced =
    entityKind != null &&
    hasReadOnlyAdvancedModules(entityKind, tenant?.capabilityTier, modules);

  const visibleSuites = useMemo(
    () =>
      filterVisibleSuites({
        suites: NAV_SUITES,
        isSuperAdmin,
        modules,
        entityKind,
        capabilityTier: tenant?.capabilityTier,
        accessByLabel: tenant?.accessByLabel,
        soleNeedsCashbook,
        cashbookItem: CASHBOOK_NAV_ITEM,
        agentBridgeEnabled: Boolean(tenant?.agentBridgeEnabled),
      }),
    [isSuperAdmin, modules, soleNeedsCashbook, entityKind, tenant?.capabilityTier, tenant?.accessByLabel, tenant?.agentBridgeEnabled],
  );
  // Company profile tabs live under "Company Details" in the menu.
  const navActive = COMPANY_TAB_LABELS.has(active) ? 'Company Details' : active;
  const activeSuite = suiteIdForActiveLabel(visibleSuites, navActive) ?? 'accounting';
  const [openSuite, setOpenSuite] = useState(activeSuite);

  useEffect(() => {
    setOpenSuite(activeSuite);
  }, [activeSuite]);

  return (
    <div className={`app-shell ${sidebarOpen ? '' : 'is-collapsed'}`}>
      <aside className="sidebar" aria-label="BookOne workspace sidebar">
        <div className="sidebar-header">
          <BrandLockup compact={!sidebarOpen} href="/dashboard" />
          <Button
            variant="secondary"
            className="icon sidebar-toggle"
            aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            onClick={() => setSidebarOpen((value) => !value)}
          >
            {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </Button>
        </div>
        {readOnlyAdvanced ? (
          <div className="sidebar-readonly-banner" title="Inventory/POS are view-only until you upgrade to sole full">
            View-only advanced modules
          </div>
        ) : null}

        <div className="sidebar-section suite-nav">
          <ListSuiteNav
            suites={visibleSuites}
            active={navActive}
            openSuite={openSuite}
            onOpenSuite={setOpenSuite}
          />
        </div>
        <div className="sidebar-identity">
          {tenant?.userFirstName || tenant?.jobTitle ? (
            <div className="sidebar-user" data-testid="bookone-signed-in">
              <p className="sidebar-user-name">{tenant.userFirstName ?? 'User'}</p>
              {tenant.jobTitle ? <p className="sidebar-user-job">{tenant.jobTitle}</p> : null}
            </div>
          ) : null}
          <div className="sidebar-foot">
            <p className="sidebar-version" data-testid="bookone-build" title={bookoneVersionLabel()}>
              {sidebarOpen ? bookoneVersionLabel() : `v${bookoneAppVersion()}\n${bookoneBuildId()}`}
            </p>
            <span className="sidebar-links">
              {tenant?.externalAccess ? null : <HelpLink />}
              <a
                className="sidebar-docs"
                href="/docs"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Documentation (opens in a new tab)"
              >
                <NavIconHint label="Documentation" hint="Step-by-step guides for every screen. Opens in a new tab.">
                  <BookOpen size={16} aria-hidden />
                </NavIconHint>
              </a>
            </span>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="cluster">
            <WorkspaceSwitcher currentName={tenant?.name} />
            {tenant && SCREEN_STANDARD[active] ? (
              <StandardChip note={standardNote(SCREEN_STANDARD[active], tenant.accountingStandard ?? 'slfrs_sme')} more={(tenant.accessByLabel?.['Accounting Standard'] ?? 'none') !== 'none'} />
            ) : null}
          </div>
          <div className="topbar-actions">
            <Suspense fallback={null}>
              <StatusToast />
            </Suspense>
            {period ? (
              <PeriodSelector
                selected={period.selected}
                available={period.available}
                compact
                timeZone={tenant?.timezone}
              />
            ) : (
              <DateQuickAccess />
            )}
            {tenant?.aiAssistant && tenant.id ? <AiButton tenantId={tenant.id} /> : null}
            <Button variant="secondary" className="icon" aria-label="Notifications">
              <Bell size={16} />
            </Button>
            <Link href="/hub" className="button secondary icon" aria-label="Invite and earn" title="Invite and earn: the BookOne Partner Hub">
              <Handshake size={16} />
            </Link>
            <Link href="/account/security" className="button secondary icon" aria-label="Security" title="Security: two-factor sign-in">
              <ShieldCheck size={16} />
            </Link>
            <form action={signOutCurrentUser}>
              <Button variant="secondary" className="icon" type="submit" aria-label="Logout" title="Logout">
                <LogOut size={16} />
              </Button>
            </form>
          </div>
        </header>
        {tenant ? <ExternalAccessBanner tenant={tenant} /> : null}
        {tenant?.emergencyNotices?.length ? <EmergencyBanner notices={tenant.emergencyNotices} /> : null}
        {tenant ? <AccessBanner tenant={tenant} /> : null}
        {tenant ? <TrialNotice tenant={tenant} /> : null}
        {COMPANY_TAB_LABELS.has(active) ? <CompanyTabs active={active} accessByLabel={tenant?.accessByLabel} /> : null}
        <DepartmentsProvider value={tenant?.departments ?? null}>{children}</DepartmentsProvider>
      </main>
    </div>
  );
}
