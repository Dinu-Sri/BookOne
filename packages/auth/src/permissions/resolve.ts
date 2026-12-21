import {
  isActionPermissionKey,
  isPrivilegedKey,
  moduleOfKey,
  permissionGrantAliases,
  type AccessLevel,
  type PermissionKey,
} from './catalog';
import {
  canWriteModule,
  entityCanReadModularHistory,
  parseEntityKind,
  type ModuleWriteKey,
} from './ceiling';

export type ResolveInput = {
  platformRole: 'super_admin' | 'user';
  rbacEnforced: boolean;
  primaryTemplateKey: string | null;
  extraTemplateKey: string | null;
  grants: { key: string; level: AccessLevel }[];
  overrides: { key: string; effect: 'allow' | 'deny' }[];
  entityKind: string;
  capabilityTier: string | null;
  modules: Partial<Record<ModuleWriteKey, boolean>>;
  legacyRole?: string | null;
  jobSlug?: string | null;
  /** The company's access state (PARTNER_PROGRAMME_DESIGN.md 6.10). Read-only works like the Viewer job for everyone. */
  accessState?: 'full' | 'read_only' | 'suspended';
  /** A partner's person through an access grant (migration 106): never the team, backups or the danger zone (design 8.7). */
  external?: boolean;
};

/** What an external member never reaches, whatever its job allows (PARTNER_PROGRAMME_DESIGN.md 8.7). */
export const EXTERNAL_DENIED_PREFIXES = ['team.', 'company.backup.', 'company.lifecycle.', 'company.reset.'] as const;

export function externalDenied(key: string): boolean {
  return EXTERNAL_DENIED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function rank(level: AccessLevel): number {
  if (level === 'write') return 2;
  if (level === 'read') return 1;
  return 0;
}

function maxLevel(a: AccessLevel, b: AccessLevel): AccessLevel {
  return rank(a) >= rank(b) ? a : b;
}

function needSatisfied(have: AccessLevel, need: 'read' | 'write'): boolean {
  if (need === 'read') return have === 'read' || have === 'write';
  return have === 'write';
}

export function privilegedLevel(primaryTemplateKey: string | null, key: string): AccessLevel {
  if (!isPrivilegedKey(key)) return 'none';
  if (key === 'team.people.write' || key === 'team.jobs.write') {
    return primaryTemplateKey === 'owner' || primaryTemplateKey === 'admin' ? 'write' : 'none';
  }
  if (key === 'team.people.read' || key === 'team.jobs.read') {
    return primaryTemplateKey === 'owner' || primaryTemplateKey === 'admin' ? 'read' : 'none';
  }
  if (key === 'company.lifecycle.write' || key === 'company.reset.write') {
    return primaryTemplateKey === 'owner' ? 'write' : 'none';
  }
  if (key === 'company.backup.write') {
    return primaryTemplateKey === 'owner' ? 'write' : 'none';
  }
  if (key === 'company.backup.read') {
    return primaryTemplateKey === 'owner' ? 'read' : 'none';
  }
  return 'none';
}

export function ceilingAllows(
  tenant: Pick<ResolveInput, 'entityKind' | 'capabilityTier' | 'modules'>,
  key: string,
  need: 'read' | 'write',
): boolean {
  const mod = moduleOfKey(key);
  const kind = parseEntityKind(tenant.entityKind);
  if (mod === 'pos' || mod === 'inventory' || mod === 'sales' || mod === 'purchase' || mod === 'rental' || mod === 'assets') {
    if (need === 'read') return entityCanReadModularHistory(kind);
    return canWriteModule(kind, tenant.capabilityTier, tenant.modules, mod);
  }
  if (kind === 'personal') {
    return (
      key.startsWith('accounting.cashbook') ||
      key.startsWith('accounting.simple_entry') ||
      key.startsWith('accounting.reports') ||
      key.startsWith('accounting.transactions')
    );
  }
  return true;
}

function fallbackFullAccess(input: ResolveInput): boolean {
  if (input.rbacEnforced) return false;
  const slug = (input.primaryTemplateKey || '').toLowerCase();
  // Unknown/empty/member/viewer must not inherit owner writes. Design: missing job is Viewer.
  return slug === 'owner' || slug === 'admin';
}

/**
 * Primary Viewer is read-only even with extra jobs, copied grants, or allow-overrides.
 * So is everyone in a company that is read-only or suspended (the access gate, P0a), owners and BookOne staff included.
 */
export function isReadOnlyJob(input: {
  primaryTemplateKey?: string | null;
  legacyRole?: string | null;
  jobSlug?: string | null;
  accessState?: 'full' | 'read_only' | 'suspended';
}): boolean {
  if (input.accessState && input.accessState !== 'full') return true;
  return [input.primaryTemplateKey, input.legacyRole, input.jobSlug].some(
    (s) => (s || '').toLowerCase() === 'viewer',
  );
}

function isWriteCatalogKey(key: string): boolean {
  return key.endsWith('.write') || isActionPermissionKey(key);
}

function grantCovers(grantKey: string, lookupKey: string): boolean {
  return permissionGrantAliases(lookupKey).includes(grantKey);
}

function writeLookupKey(requested: string): string {
  const raw = String(requested);
  const prefix = raw.replace(/\.(read|write)$/, '');
  if (isActionPermissionKey(raw)) return raw;
  if (isActionPermissionKey(prefix)) return prefix;
  return `${prefix}.write`;
}

function overrideMatches(overrideKey: string, lookupKey: string): boolean {
  return permissionGrantAliases(lookupKey).includes(overrideKey);
}

export function resolveLevel(input: ResolveInput, key: string): AccessLevel {
  if (key.startsWith('control_room')) {
    return input.platformRole === 'super_admin' ? 'write' : 'none';
  }
  const needWrite = isWriteCatalogKey(key);
  if (needWrite && isReadOnlyJob(input)) return 'none';
  const need: 'read' | 'write' = needWrite ? 'write' : 'read';
  if (!ceilingAllows(input, key, need)) {
    if (need === 'write' && ceilingAllows(input, key, 'read')) {
      // fall through to see if they have read via job — but this key is a write key
    } else if (need === 'write') {
      return 'none';
    } else {
      return 'none';
    }
  }
  if (need === 'write' && !ceilingAllows(input, key, 'write')) return 'none';
  if (need === 'read' && !ceilingAllows(input, key, 'read')) return 'none';

  // Privileged keys (backup, lifecycle, reset, team) stay on privilegedLevel even
  // when RBAC is off. Admin must not inherit Owner-only backup via fallbackFullAccess.
  if (fallbackFullAccess(input) && !isPrivilegedKey(key)) {
    if (need === 'write' && ceilingAllows(input, key, 'write')) return 'write';
    if (ceilingAllows(input, key, 'read')) return isWriteCatalogKey(key) ? 'write' : 'read';
  }

  let have: AccessLevel = 'none';
  if (isPrivilegedKey(key)) {
    have = privilegedLevel(input.primaryTemplateKey, key);
  } else {
    for (const g of input.grants) {
      if (grantCovers(g.key, key)) have = maxLevel(have, g.level);
      if (key.endsWith('.read') && g.key === key.replace(/\.read$/, '.write') && g.level === 'write') {
        have = maxLevel(have, 'read');
      }
    }
  }

  const deny = input.overrides.find((o) => overrideMatches(o.key, key) && o.effect === 'deny');
  if (deny) return 'none';
  const allow = input.overrides.find((o) => overrideMatches(o.key, key) && o.effect === 'allow' && !isPrivilegedKey(key));
  if (allow) have = maxLevel(have, isWriteCatalogKey(key) ? 'write' : 'read');

  if (key.endsWith('.read') && have === 'none') {
    const writeHave = resolveWriteOnly(input, key.replace(/\.read$/, '.write'));
    if (writeHave === 'write') return 'read';
  }
  return have;
}

function resolveWriteOnly(input: ResolveInput, writeKey: string): AccessLevel {
  if (isPrivilegedKey(writeKey)) return privilegedLevel(input.primaryTemplateKey, writeKey);
  let have: AccessLevel = 'none';
  for (const g of input.grants) {
    if (grantCovers(g.key, writeKey)) have = maxLevel(have, g.level);
  }
  return have;
}

export function allows(input: ResolveInput, key: PermissionKey | string, need: 'read' | 'write'): boolean {
  if (input.external && externalDenied(String(key))) return false;
  const prefix = String(key).replace(/\.(read|write)$/, '');
  if (need === 'write') {
    if (isReadOnlyJob(input)) return false;
    const lookup = writeLookupKey(key);
    if (!ceilingAllows(input, lookup, 'write')) return false;
    return resolveLevel(input, lookup) === 'write';
  }
  if (isActionPermissionKey(String(key)) || isActionPermissionKey(prefix)) {
    const leaf = isActionPermissionKey(String(key)) ? String(key) : prefix;
    if (!ceilingAllows(input, leaf, 'read')) return false;
    return needSatisfied(resolveLevel(input, leaf), 'read');
  }
  if (!ceilingAllows(input, `${prefix}.read`, 'read')) return false;
  const writeHave = resolveLevel(input, `${prefix}.write`);
  const readHave = resolveLevel(input, `${prefix}.read`);
  return needSatisfied(maxLevel(writeHave, readHave), 'read');
}
