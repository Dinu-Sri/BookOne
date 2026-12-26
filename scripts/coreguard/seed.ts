import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import postgres from 'postgres';
import { closeMaintenanceDb, maintenanceSql } from '../../packages/db/src/maintenance-db';
import { chartOfAccountsForEntity, classifiedSeedValues } from '../../packages/accounting/src/index';
import { CATALOG_VERSION } from '../../packages/auth/src/permissions/catalog';
import { JOB_TEMPLATES } from '../../packages/auth/src/permissions/templates';

export type SeededUser = {
  id: string;
  authUserId: string;
  email: string;
  password: string;
  name: string;
  job: 'owner' | 'viewer';
};

export type SeededCompany = {
  tenantId: string;
  name: string;
  slug: string;
  owner: SeededUser;
  viewer?: SeededUser;
};

export type PilotSeed = {
  runId: string;
  companies: { alpha: SeededCompany; beta: SeededCompany };
  /** Companies a test made itself; cleaned up too. */
  extraTenantIds?: string[];
};

const PASSWORD = 'Pilot-coreguard-1101!';

async function insertCredential(
  sql: postgres.Sql,
  email: string,
  name: string,
  password: string,
): Promise<string> {
  const authUserId = randomUUID();
  const hashed = await hashPassword(password);
  await sql`
    INSERT INTO auth_users (id, name, email, "emailVerified", "createdAt", "updatedAt")
    VALUES (${authUserId}, ${name}, ${email}, TRUE, NOW(), NOW())
  `;
  await sql`
    INSERT INTO auth_accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
    VALUES (${randomUUID()}, ${authUserId}, ${authUserId}, 'credential', ${hashed}, NOW(), NOW())
  `;
  return authUserId;
}

async function seedCompany(
  sql: postgres.Sql,
  runId: string,
  kind: 'alpha' | 'beta',
  withViewer: boolean,
): Promise<SeededCompany> {
  const tenantId = randomUUID();
  const slug = `cg-${kind}-${runId.slice(0, 8)}`;
  const name = kind === 'alpha' ? `Pilot Alpha ${runId.slice(0, 8)}` : `Pilot Beta ${runId.slice(0, 8)}`;
  const modules = { sales: true, purchase: true, inventory: false, pos: false, rental: false, hr: false };
  await sql`
    INSERT INTO tenants (id, name, slug, plan, environment, status, modules, entity_kind, capability_tier, rbac_enforced)
    VALUES (
      ${tenantId},
      ${name},
      ${slug},
      'starter',
      'staging',
      'active',
      ${sql.json(modules)},
      'company',
      'full',
      TRUE
    )
  `;
  await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
  await sql`
    INSERT INTO company_profiles (id, tenant_id, legal_name, country, base_currency, timezone)
    VALUES (${randomUUID()}, ${tenantId}, ${name}, 'Sri Lanka', 'LKR', 'Asia/Colombo')
  `;

  const ownerEmail = `pilot-owner-${kind}-${runId.slice(0, 8)}@bookone.test`.toLowerCase();
  const ownerAuthId = await insertCredential(sql, ownerEmail, `Pilot Owner ${kind}`, PASSWORD);
  const ownerId = randomUUID();
  await sql`
    INSERT INTO users (id, tenant_id, active_tenant_id, email, name, password_hash, role)
    VALUES (${ownerId}, ${tenantId}, ${tenantId}, ${ownerEmail}, ${'Pilot Owner ' + kind}, 'better-auth-managed', 'admin')
  `;

  for (const job of JOB_TEMPLATES) {
    await sql`
      INSERT INTO tenant_roles (id, tenant_id, name, slug, template_key, template_version, is_locked)
      VALUES (
        ${randomUUID()},
        ${tenantId},
        ${job.name},
        ${job.slug},
        ${job.key},
        ${String(CATALOG_VERSION)},
        ${job.key === 'owner' ? '1' : '0'}
      )
    `;
  }
  const [ownerRole] = await sql<{ id: string }[]>`
    SELECT id FROM tenant_roles WHERE tenant_id = ${tenantId} AND slug = 'owner' LIMIT 1
  `;
  await sql`
    INSERT INTO tenant_memberships (id, tenant_id, user_id, role, primary_role_id, status)
    VALUES (${randomUUID()}, ${tenantId}, ${ownerId}, 'owner', ${ownerRole?.id ?? null}, 'active')
  `;

  const pack = chartOfAccountsForEntity('company');
  for (const account of pack) {
    const seed = classifiedSeedValues(account);
    await sql`
      INSERT INTO accounts (
        id, tenant_id, code, name, type, normal_side, subtype, purpose, is_group, is_system,
        is_contra, cash_flow_class, liquidity, reconcilable, control_role, is_active, version
      ) VALUES (
        ${randomUUID()}, ${tenantId}, ${seed.code}, ${seed.name}, ${seed.type}, ${seed.normalSide},
        ${seed.subtype}, ${seed.purpose}, ${seed.isGroup}, ${seed.isSystem}, ${seed.isContra},
        ${seed.cashFlowClass}, ${seed.liquidity}, ${seed.reconcilable}, ${seed.controlRole}, '1', 1
      )
    `;
  }

  const company: SeededCompany = {
    tenantId,
    name,
    slug,
    owner: {
      id: ownerId,
      authUserId: ownerAuthId,
      email: ownerEmail,
      password: PASSWORD,
      name: `Pilot Owner ${kind}`,
      job: 'owner',
    },
  };

  if (withViewer) {
    const viewerEmail = `pilot-viewer-${kind}-${runId.slice(0, 8)}@bookone.test`.toLowerCase();
    const viewerAuthId = await insertCredential(sql, viewerEmail, `Pilot Viewer ${kind}`, PASSWORD);
    const viewerId = randomUUID();
    await sql`
      INSERT INTO users (id, tenant_id, active_tenant_id, email, name, password_hash, role)
      VALUES (${viewerId}, ${tenantId}, ${tenantId}, ${viewerEmail}, ${'Pilot Viewer ' + kind}, 'better-auth-managed', 'member')
    `;
    const [viewerRole] = await sql<{ id: string }[]>`
      SELECT id FROM tenant_roles WHERE tenant_id = ${tenantId} AND slug = 'viewer' LIMIT 1
    `;
    await sql`
      INSERT INTO tenant_memberships (id, tenant_id, user_id, role, primary_role_id, status)
      VALUES (${randomUUID()}, ${tenantId}, ${viewerId}, 'viewer', ${viewerRole?.id ?? null}, 'active')
    `;
    company.viewer = {
      id: viewerId,
      authUserId: viewerAuthId,
      email: viewerEmail,
      password: PASSWORD,
      name: `Pilot Viewer ${kind}`,
      job: 'viewer',
    };
  }

  return company;
}

export async function seedPilotCompanies(databaseUrl: string): Promise<PilotSeed> {
  const runId = randomUUID();
  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const alpha = await seedCompany(sql, runId, 'alpha', true);
    const beta = await seedCompany(sql, runId, 'beta', false);
    await sql`SELECT set_config('app.current_tenant_id', '', false)`;
    return { runId, companies: { alpha, beta } };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

/** Opening stock for seeded stock levels: movements (CG-I01) and the ledger entry for their value (CG-I03). */
export async function insertPilotOpeningStock(
  sql: postgres.Sql,
  input: {
    tenantId: string;
    userId: string;
    locationId: string;
    items: Array<{ productId: string; qty: string }>;
    /** A FIFO company (every new company from 2.82.0): the opening stock is also its first lots, at the product cost. */
    fifoLots?: boolean;
  },
): Promise<void> {
  const transactionId = randomUUID();
  const journalId = randomUUID();
  await sql.begin(async (tx) => {
    for (const item of input.items) {
      await tx`
        INSERT INTO inventory_movements (
          id, tenant_id, user_id, movement_type, product_id, quantity, unit_cost, to_location_id, reference_type, memo, movement_date
        ) SELECT ${randomUUID()}::uuid, ${input.tenantId}::uuid, ${input.userId}::uuid, 'adjustment', p.id, ${item.qty}::numeric, p.unit_cost, ${input.locationId}::uuid,
                 'opening', 'Pilot opening stock', to_char(now(), 'YYYY-MM-DD')
            FROM inventory_products p WHERE p.id = ${item.productId}
      `;
      if (input.fifoLots) {
        await tx`
          INSERT INTO inventory_cost_layers (tenant_id, product_id, location_id, qty_received, qty_remaining, unit_cost, received_on, source_type)
          SELECT ${input.tenantId}::uuid, p.id, ${input.locationId}::uuid, ${item.qty}::numeric, ${item.qty}::numeric, p.unit_cost,
                 to_char(now(), 'YYYY-MM-DD'), 'opening'
            FROM inventory_products p WHERE p.id = ${item.productId}
        `;
      }
    }
    const [value] = await tx<{ amount: string }[]>`
      SELECT SUM(quantity * unit_cost)::numeric(14,2)::text AS amount FROM inventory_movements
       WHERE tenant_id = ${input.tenantId} AND reference_type = 'opening' AND memo = 'Pilot opening stock'`;
    const account = async (code: string) =>
      (await tx<{ id: string }[]>`SELECT id FROM accounts WHERE tenant_id = ${input.tenantId} AND code = ${code}`)[0]!.id;
    const stock = await account('5100');
    await tx`
      INSERT INTO transactions (id, tenant_id, user_id, accounting_type, direction, party, description, amount, currency, payment_method, payment_account_id, date, is_already_settled)
      VALUES (${transactionId}, ${input.tenantId}, ${input.userId}, 'adjustment', 'move_money', 'Opening stock', 'Pilot opening stock', ${value!.amount}, 'LKR', 'journal', ${stock}, to_char(now(), 'YYYY-MM-DD'), '1')`;
    await tx`
      INSERT INTO journal_entries (id, tenant_id, user_id, transaction_id, memo, entry_date, is_balanced)
      VALUES (${journalId}, ${input.tenantId}, ${input.userId}, ${transactionId}, 'Pilot opening stock', to_char(now(), 'YYYY-MM-DD'), '1')`;
    await tx`
      INSERT INTO journal_lines (id, tenant_id, journal_entry_id, account_id, side, amount)
      VALUES (${randomUUID()}, ${input.tenantId}, ${journalId}, ${stock}, 'debit', ${value!.amount}),
             (${randomUUID()}, ${input.tenantId}, ${journalId}, ${await account('3000')}, 'credit', ${value!.amount})`;
    await tx`
      INSERT INTO audit_log (id, tenant_id, user_id, action, table_name, record_id)
      VALUES (${randomUUID()}, ${input.tenantId}, ${input.userId}, 'CREATE', 'transactions', ${transactionId})`;
  });
}

export async function cleanupPilotSeed(databaseUrl: string, seed: PilotSeed): Promise<void> {
  const tenantIds = [seed.companies.alpha.tenantId, seed.companies.beta.tenantId, ...(seed.extraTenantIds ?? [])];
  const emails = [
    seed.companies.alpha.owner.email,
    seed.companies.alpha.viewer?.email,
    seed.companies.beta.owner.email,
  ].filter((value): value is string => Boolean(value));
  // CoreGuard §4.6: the cleanup deletes the pilot's own ledger rows, which only the maintenance login may do,
  // in one transaction that starts with the maintenance reason (every statement is logged in coreguard.bypass_log).
  // The pilot only targets allowlisted local test databases, whose login is a superuser and so a member of
  // coreguard_maintenance; it doubles as the maintenance login when MAINTENANCE_DATABASE_URL is not set.
  if (!process.env.MAINTENANCE_DATABASE_URL?.trim()) process.env.MAINTENANCE_DATABASE_URL = databaseUrl;
  const client = maintenanceSql();
  try {
    await client.begin(async (sql) => {
      await sql`SET LOCAL bookone.ledger_maintenance = 'coreguard_cleanup'`;
      for (const tenantId of tenantIds) {
        await sql`SELECT set_config('app.current_tenant_id', ${tenantId}, false)`;
        await sql`SELECT set_config('app.tenant_id', ${tenantId}, false)`;
        // AI credits (migration 098) name its runs and its AI credits invoices, so they go first.
        const credits = await sql<{ t: string | null }[]>`SELECT to_regclass('public.ai_credit_draws')::text AS t`;
        if (credits[0]?.t) {
          // Credits bought on the billing company's invoices belong to its customers; their draws go with them.
          const lots = sql`SELECT id FROM ai_credit_lots WHERE tenant_id = ${tenantId}
                             OR invoice_id IN (SELECT id FROM platform_invoices WHERE billing_tenant_id = ${tenantId})`;
          await sql`DELETE FROM ai_credit_draws WHERE tenant_id = ${tenantId} OR lot_id IN (${lots})`;
          await sql`DELETE FROM ai_credit_usage WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM ai_credit_lots WHERE id IN (${lots})`;
        }
        // Marketplace orders (migration 120) of the company as customer or provider, and BookOne's fee statements to or from it.
        const market = await sql<{ t: string | null }[]>`SELECT to_regclass('public.service_orders')::text AS t`;
        if (market[0]?.t) {
          const orders = (await sql<{ id: string }[]>`SELECT id FROM service_orders WHERE tenant_id = ${tenantId} OR provider_tenant_id = ${tenantId}`).map((r) => r.id);
          const charges = (await sql<{ id: string }[]>`SELECT id FROM service_charges WHERE order_id = ANY (${orders}::uuid[])`).map((r) => r.id);
          const fees = (await sql<{ id: string }[]>`SELECT id FROM platform_fee_statements WHERE billing_tenant_id = ${tenantId} OR id IN (SELECT statement_id FROM platform_fee_lines WHERE charge_id = ANY (${charges}::uuid[]))`).map((r) => r.id);
          for (const table of ['platform_fee_events', 'platform_fee_payments', 'platform_fee_lines']) await sql.unsafe(`DELETE FROM ${table} WHERE statement_id = ANY ($1::uuid[])`, [fees]);
          await sql`DELETE FROM platform_fee_statements WHERE id = ANY (${fees}::uuid[])`;
          for (const table of ['service_refunds', 'service_payments']) await sql.unsafe(`DELETE FROM ${table} WHERE charge_id = ANY ($1::uuid[])`, [charges]);
          for (const table of ['service_files', 'service_messages', 'service_reviews', 'service_disputes', 'service_order_events', 'service_charges', 'service_quotes']) await sql.unsafe(`DELETE FROM ${table} WHERE order_id = ANY ($1::uuid[])`, [orders]);
          await sql`DELETE FROM service_orders WHERE id = ANY (${orders}::uuid[])`;
          await sql`DELETE FROM service_company_settings WHERE tenant_id = ${tenantId}`;
          await sql`UPDATE partner_orgs SET own_tenant_id = NULL WHERE own_tenant_id = ${tenantId}`;
        }
        // Partner payouts (migration 104) paid from the company as billing company name its parties, bills and payments.
        const payouts = await sql<{ t: string | null }[]>`SELECT to_regclass('public.partner_payout_runs')::text AS t`;
        if (payouts[0]?.t) {
          const lines = sql`SELECT l.id FROM partner_payout_lines l JOIN partner_payout_runs r ON r.id = l.run_id WHERE r.billing_tenant_id = ${tenantId}`;
          await sql`DELETE FROM partner_commission_entries WHERE payout_line_id IN (${lines})`;
          await sql`DELETE FROM partner_payout_line_payments WHERE line_id IN (${lines})`;
          await sql`DELETE FROM partner_payout_lines WHERE run_id IN (SELECT id FROM partner_payout_runs WHERE billing_tenant_id = ${tenantId})`;
          await sql`DELETE FROM partner_payout_runs WHERE billing_tenant_id = ${tenantId}`;
          await sql`DELETE FROM partner_commission_bookings WHERE billing_tenant_id = ${tenantId}`;
          await sql`DELETE FROM partner_billing_parties WHERE billing_tenant_id = ${tenantId}`;
        }
        // Resellers (migration 109): what the company was billed through, before its subscription and people.
        const resellers = await sql<{ t: string | null }[]>`SELECT to_regclass('public.reseller_links')::text AS t`;
        if (resellers[0]?.t) {
          const own = sql`SELECT id FROM reseller_invoices WHERE billing_tenant_id = ${tenantId} OR id IN (SELECT invoice_id FROM reseller_invoice_lines WHERE tenant_id = ${tenantId})`;
          await sql`DELETE FROM reseller_overdue_events WHERE invoice_id IN (${own})`;
          await sql`DELETE FROM reseller_credits WHERE invoice_id IN (${own})`;
          await sql`DELETE FROM reseller_payments WHERE invoice_id IN (${own})`;
          const ids = await sql<{ id: string }[]>`${own}`;
          await sql`DELETE FROM reseller_invoice_lines WHERE invoice_id = ANY (${ids.map((r) => r.id)}::uuid[])`;
          await sql`DELETE FROM reseller_invoices WHERE id = ANY (${ids.map((r) => r.id)}::uuid[])`;
          await sql`DELETE FROM reseller_links WHERE tenant_id = ${tenantId}`;
        }
        // BookOne invoices (migration 097) to or from the company: they name its documents and subscription, so they go first.
        const invoices = await sql<{ t: string | null }[]>`SELECT to_regclass('public.platform_invoices')::text AS t`;
        if (invoices[0]?.t) {
          const mine = sql`SELECT id FROM platform_invoices WHERE tenant_id = ${tenantId} OR billing_tenant_id = ${tenantId}`;
          await sql`DELETE FROM platform_dunning_events WHERE invoice_id IN (${mine})`;
          await sql`DELETE FROM platform_payments WHERE invoice_id IN (${mine})`;
          await sql`DELETE FROM platform_invoice_lines WHERE invoice_id IN (${mine}) OR related_tenant_id = ${tenantId}`;
          await sql`DELETE FROM platform_invoices WHERE tenant_id = ${tenantId} OR billing_tenant_id = ${tenantId}`;
          await sql`UPDATE platform_billing_settings SET billing_tenant_id = NULL WHERE billing_tenant_id = ${tenantId}`;
        }
        const commerceTable = await sql<{ t: string | null }[]>`SELECT to_regclass('public.commerce_connections')::text AS t`;
        if (commerceTable[0]?.t) {
          // Newer commerce tables (WP0-WP7); some may not exist on older databases.
          for (const table of [
            // Brand websites (migration 089) before the channels they stand on; G25 lets the maintenance login delete them.
            'storefront_payments',
            'storefront_gateways',
            'storefront_site_hosts',
            'storefront_sites',
            'commerce_api_calls',
            'commerce_webhook_deliveries',
            'commerce_webhooks',
            'commerce_customers',
            'commerce_reservations',
            'commerce_stock_commitments',
            'commerce_channel_products',
            'commerce_publish_claims',
            'commerce_mapping_proposals',
          ]) {
            const exists = await sql<{ t: string | null }[]>`SELECT to_regclass(${`public.${table}`})::text AS t`;
            if (exists[0]?.t) await sql`DELETE FROM ${sql(table)} WHERE tenant_id = ${tenantId}`;
          }
          await sql`DELETE FROM commerce_order_events WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_order_lines WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_refunds WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_idempotency WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_orders WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_outbox WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_checkpoints WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_product_mappings WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_credentials WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_activity WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM commerce_connections WHERE tenant_id = ${tenantId}`;
        }
        // The Document Inbox (migrations 044 to 048): its rows name the company and the person who sent the file.
        for (const table of ['approvals', 'operations', 'jobs', 'facts_keys', 'proposals', 'batches', 'upload_sessions', 'documents', 'blobs', 'oauth_codes', 'connections', 'settings'].map((t) => `agent_bridge_${t}`)) {
          const exists = await sql<{ t: string | null }[]>`SELECT to_regclass(${`public.${table}`})::text AS t`;
          if (exists[0]?.t) await sql`DELETE FROM ${sql(table)} WHERE tenant_id = ${tenantId}`;
        }
        await sql`DELETE FROM ops_idempotency WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM ledger_operations WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM party_advance_allocations WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM party_advances WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM rental_booking_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM rental_events WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM sales_invoice_sources WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tax_invoice_sequences WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM sales_settings WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM purchase_settings WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM settlement_allocations WHERE tenant_id = ${tenantId}`;
        for (const table of ['stocktake_write_downs', 'stocktake_postings', 'stocktake_events', 'stocktake_count_attempts', 'stocktake_baselines', 'stocktake_lines', 'stocktake_holds', 'stocktake_sessions', 'stocktake_campaigns', 'stocktake_schedules']) {
          // Present once migrations 075/076 (081: campaigns, schedules) have run; before the stock documents they link to; older test databases do not have them.
          const exists = await sql<{ t: string | null }[]>`SELECT to_regclass(${`public.${table}`})::text AS t`;
          if (exists[0]?.t) await sql`DELETE FROM ${sql(table)} WHERE tenant_id = ${tenantId}`;
        }
        for (const table of [
          // AI runs and chats go after the reconciliation cases that name a run (migration 088), below.
          'ai_recon_shadow', 'bank_reconciliation_rules', 'ai_feedback', 'ai_steps', 'ai_messages', 'ai_usage_month', 'ai_settings',
          'input_vat_true_ups', 'input_vat_apportionments', 'input_vat_settings',
          'fx_revaluation_lines', 'fx_revaluations', 'fx_settlements', 'fx_rates', 'fx_settings', 'deferred_revenue_releases', 'deferred_revenue_schedules', 'settlement_batch_lines', 'settlement_batches', 'settlement_channels', 'loyalty_consumptions', 'loyalty_entries', 'loyalty_settings', 'withholding_deductions', 'asset_verification_items', 'asset_events', 'asset_files', 'asset_verification_rounds', 'asset_codes', 'asset_disposals', 'asset_depreciation_lines', 'asset_depreciation_runs', 'assets',
          'asset_acceptances', 'asset_areas', 'asset_departments', 'asset_categories', 'asset_settings',
        ]) {
          // Present once migrations 077/078/079/082/083 have run; before the documents, transactions, locations and accounts they link to.
          const exists = await sql<{ t: string | null }[]>`SELECT to_regclass(${`public.${table}`})::text AS t`;
          if (exists[0]?.t) await sql`DELETE FROM ${sql(table)} WHERE tenant_id = ${tenantId}`;
        }
        await sql`DELETE FROM inventory_cost_layer_consumptions WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_cost_layers WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_movements WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_stock_doc_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_stock_docs WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM cheques WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM business_document_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM business_documents WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_stock_levels WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_products WHERE tenant_id = ${tenantId}`;
        await sql`UPDATE inventory_product_categories SET parent_id = NULL WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_product_categories WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM inventory_settings WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_case_book_transactions WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_case_bank_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_outstanding_items WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_events WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_snapshots WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_session_imports WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_reconciliation_cases WHERE tenant_id = ${tenantId}`;
        for (const table of ['ai_runs', 'ai_sessions']) {
          // After the reconciliation cases that name a run; before the sessions a run works on.
          const exists = await sql<{ t: string | null }[]>`SELECT to_regclass(${`public.${table}`})::text AS t`;
          if (exists[0]?.t) await sql`DELETE FROM ${sql(table)} WHERE tenant_id = ${tenantId}`;
        }
        await sql`DELETE FROM bank_reconciliation_sessions WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_import_issues WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_statement_import_events WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_statement_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_statement_imports WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_statement_profile_versions WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM bank_statement_profiles WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM opening_balance_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM opening_balance_runs WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM journal_lines WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM journal_entries WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM transactions WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM locations WHERE tenant_id = ${tenantId}`;
        const departments = await sql<{ t: string | null }[]>`SELECT to_regclass('public.departments')::text AS t`;
        if (departments[0]?.t) {
          // Migration 115: people name a default department, and a sub-department its department.
          await sql`UPDATE tenant_memberships SET default_department_id = NULL WHERE tenant_id = ${tenantId} AND default_department_id IS NOT NULL`;
          await sql`DELETE FROM department_settings WHERE tenant_id = ${tenantId}`;
          await sql`UPDATE departments SET parent_id = NULL WHERE tenant_id = ${tenantId} AND parent_id IS NOT NULL`;
          await sql`DELETE FROM departments WHERE tenant_id = ${tenantId}`;
        }
        const statements = await sql<{ t: string | null }[]>`SELECT to_regclass('public.statement_settings')::text AS t`;
        if (statements[0]?.t) await sql`DELETE FROM statement_settings WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM brands WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM parties WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM audit_log WHERE tenant_id = ${tenantId}`;
        // Access grants (migration 106): the access log, then (after the memberships) the grants, which name the jobs.
        const grants = await sql<{ t: string | null }[]>`SELECT to_regclass('public.access_grants')::text AS t`;
        if (grants[0]?.t) await sql`DELETE FROM external_access_log WHERE tenant_id = ${tenantId}`;
        // Notices about that access (migration 108): what was told, and how the company wants to hear of changes.
        const notices = await sql<{ t: string | null }[]>`SELECT to_regclass('public.access_notices')::text AS t`;
        if (notices[0]?.t) {
          await sql`DELETE FROM access_ending_notices WHERE grant_id IN (SELECT id FROM access_grants WHERE tenant_id = ${tenantId})`;
          await sql`DELETE FROM access_notices WHERE tenant_id = ${tenantId}`;
        }
        // Support and emergency access (migration 107): before the grants, people and company they name.
        const support = await sql<{ t: string | null }[]>`SELECT to_regclass('public.support_tickets')::text AS t`;
        if (support[0]?.t) {
          await sql`DELETE FROM support_ticket_files WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM support_ticket_messages WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM support_tickets WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM support_links WHERE tenant_id = ${tenantId}`;
          await sql`DELETE FROM emergency_access_acks WHERE request_id IN (SELECT id FROM emergency_access_requests WHERE tenant_id = ${tenantId})`;
          await sql`DELETE FROM emergency_access_requests WHERE tenant_id = ${tenantId}`;
        }
        await sql`DELETE FROM accounts WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tenant_permission_overrides WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tenant_membership_roles WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tenant_role_permissions WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tenant_teams WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tax_profiles WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tenant_memberships WHERE tenant_id = ${tenantId}`;
        if (grants[0]?.t) await sql`DELETE FROM access_grants WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM tenant_roles WHERE tenant_id = ${tenantId}`;
        await sql`DELETE FROM company_profiles WHERE tenant_id = ${tenantId}`;
        await sql`UPDATE users SET active_tenant_id = NULL WHERE active_tenant_id = ${tenantId}`;
        // Subscriptions (migration 096): add-ons naming the company or on its subscription, then history, then the subscription.
        const billing = await sql<{ t: string | null }[]>`SELECT to_regclass('public.platform_subscriptions')::text AS t`;
        if (billing[0]?.t) {
          await sql`DELETE FROM platform_subscription_items WHERE related_tenant_id = ${tenantId}
                     OR subscription_id IN (SELECT id FROM platform_subscriptions WHERE tenant_id = ${tenantId})`;
          await sql`DELETE FROM platform_subscription_events WHERE tenant_id = ${tenantId}
                     OR subscription_id IN (SELECT id FROM platform_subscriptions WHERE tenant_id = ${tenantId})`;
          await sql`DELETE FROM platform_subscriptions WHERE tenant_id = ${tenantId}`;
        }
        // The access history (migration 090) names the company; the maintenance reason lets it go.
        const accessEvents = await sql<{ t: string | null }[]>`SELECT to_regclass('public.tenant_access_events')::text AS t`;
        if (accessEvents[0]?.t) await sql`DELETE FROM tenant_access_events WHERE tenant_id = ${tenantId}`;
      }
      // Operator actions the pilot owner took in the Control Room (issuing a BookOne invoice) name it in the platform audit.
      const platformAudit = await sql<{ t: string | null }[]>`SELECT to_regclass('public.platform_audit_events')::text AS t`;
      if (platformAudit[0]?.t) await sql`DELETE FROM platform_audit_events WHERE actor_user_id IN (SELECT id FROM users WHERE tenant_id = ANY(${tenantIds}))`;
      // Migration 013 gives every company a till; one that ran while the pilot was open gave these companies theirs.
      await sql`DELETE FROM pos_registers WHERE tenant_id = ANY(${tenantIds})`;
      // Last: a person of one company can have rows in another one.
      await sql`DELETE FROM users WHERE tenant_id = ANY(${tenantIds})`;
      await sql`DELETE FROM tenants WHERE id = ANY(${tenantIds})`;
      if (emails.length) {
        await sql`DELETE FROM auth_accounts WHERE "userId" IN (SELECT id FROM auth_users WHERE email IN ${sql(emails)})`;
        await sql`DELETE FROM auth_sessions WHERE "userId" IN (SELECT id FROM auth_users WHERE email IN ${sql(emails)})`;
        await sql`DELETE FROM auth_users WHERE email IN ${sql(emails)}`;
      }
    });
  } finally {
    await closeMaintenanceDb();
  }
}
