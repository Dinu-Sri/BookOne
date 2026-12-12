/** Guard G24 (migration 087): BookOne's built-in AI keeps its record (docs/AI_AGENTS_DESIGN.md section 7). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { must } from './clean-company';
import { createHarness, runPostgres, type Harness } from './pg-harness';

const FILE = path.resolve(__dirname, '../../db/migrations/087_ai_agents.sql');
const T = 'fa240000-0000-0000-0000-000000000001';
const OTHER = 'fa240000-0000-0000-0000-000000000002';
const U = 'fa240000-0000-0000-0000-000000000003';
const S = 'fa240000-0000-0000-0000-000000000004'; // a chat of T
const S_OTHER = 'fa240000-0000-0000-0000-000000000005'; // a chat of OTHER

let n = 0;
const id = () => `fa241000-0000-0000-0000-${String((n += 1)).padStart(12, '0')}`;
const G24 = /COREGUARD G24/;

describe.skipIf(!runPostgres)('G24 built-in AI record', () => {
  let h: Harness;
  const model = async (modelId: string) => String(await h.scalar('admin', `SELECT id FROM platform_ai_models WHERE model_id = '${modelId}'`));

  beforeAll(async () => {
    h = await createHarness('ai087'); // runs 087 twice, as every start does
    await must(
      h,
      'admin',
      `INSERT INTO users(id) VALUES ('${U}');
       INSERT INTO tenants(id,name) VALUES ('${T}','Lanka Fresh'),('${OTHER}','Someone else');
       INSERT INTO ai_sessions(id,tenant_id,user_id) VALUES ('${S}','${T}','${U}'),('${S_OTHER}','${OTHER}','${U}');`,
    );
  }, 60_000);
  afterAll(async () => {
    await h?.drop();
  });

  it('the migration can run again and seeds the providers, the Claude models and the defaults once', async () => {
    expect(await h.exec('admin', readFileSync(FILE, 'utf8'))).toBeNull();
    expect(await h.scalar('admin', 'SELECT count(*) FROM platform_ai_providers')).toBe('4');
    expect(await h.scalar('admin', 'SELECT count(*) FROM platform_ai_models')).toBe('3');
    expect(await h.scalar('admin', `SELECT string_agg(provider || ':' || enabled, ',' ORDER BY provider) FROM platform_ai_providers`)).toBe(
      'anthropic:true,deepseek:false,openai:false,openrouter:false',
    );
    expect(await h.scalar('admin', `SELECT roles -> 'main' ->> 0 FROM platform_ai_settings`)).toBe(await model('claude-sonnet-5-5'));
  });

  it('a role uses only models approved for it and not retired', async () => {
    const haiku = await model('claude-haiku-5-5');
    const sonnet = await model('claude-sonnet-5-5');
    expect(await h.exec('admin', `INSERT INTO ai_settings(tenant_id, roles) VALUES ('${T}', '{"main": ["${haiku}"]}')`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_settings(tenant_id, roles) VALUES ('${T}', '{"boss": ["${sonnet}"]}')`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_settings(tenant_id, roles) VALUES ('${T}', '{"main": []}')`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_settings(tenant_id, roles) VALUES ('${T}', '{"main": ["not-a-model"]}')`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_settings(tenant_id, roles) VALUES ('${T}', '{"main": ["${sonnet}"]}')`)).toBeNull();
    expect(await h.exec('admin', `UPDATE platform_ai_settings SET roles = roles - 'main'`)).toMatch(G24);
  });

  it('a model keeps a role and stays in service while it is used for that role', async () => {
    const sonnet = await model('claude-sonnet-5-5');
    expect(await h.exec('admin', `UPDATE platform_ai_models SET approved_roles = ARRAY['reconcile'] WHERE id = '${sonnet}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE platform_ai_models SET retired_at = now() WHERE id = '${sonnet}'`)).toMatch(G24);
    expect(await h.exec('admin', `DELETE FROM platform_ai_models WHERE id = '${sonnet}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE platform_ai_models SET model_id = 'claude-sonnet-9' WHERE id = '${sonnet}'`)).toMatch(G24);
    // A model nobody uses can lose a role, be retired and be removed.
    const spare = id();
    await must(h, 'admin', `INSERT INTO platform_ai_models(id,provider,model_id,display_name,price_input,price_output,context_tokens,approved_roles)
      VALUES ('${spare}','openai','spare-model','Spare',1,2,128000,ARRAY['light'])`);
    expect(await h.exec('admin', `UPDATE platform_ai_models SET approved_roles = '{}' WHERE id = '${spare}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE platform_ai_models SET retired_at = now() WHERE id = '${spare}'`)).toBeNull();
    expect(await h.exec('admin', `DELETE FROM platform_ai_models WHERE id = '${spare}'`)).toBeNull();
    // Prices and approvals can change.
    expect(await h.exec('admin', `UPDATE platform_ai_models SET price_input = 2.5 WHERE id = '${sonnet}'`)).toBeNull();
  });

  it('a provider key is kept only encrypted, with at most four characters shown', async () => {
    const nonce = `'\\x${'00'.repeat(12)}'::bytea`;
    const tag = `'\\x${'11'.repeat(16)}'::bytea`;
    const cipher = `'\\x${'22'.repeat(40)}'::bytea`;
    expect(await h.exec('admin', `UPDATE platform_ai_providers SET key_ciphertext = ${cipher} WHERE provider = 'openai'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE platform_ai_providers SET key_ciphertext = ${cipher}, key_nonce = '\\x00'::bytea, key_tag = ${tag}, key_last4 = 'ab12' WHERE provider = 'openai'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE platform_ai_providers SET key_ciphertext = ${cipher}, key_nonce = ${nonce}, key_tag = ${tag} WHERE provider = 'openai'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE platform_ai_providers SET key_ciphertext = ${cipher}, key_nonce = ${nonce}, key_tag = ${tag}, key_last4 = 'ab12' WHERE provider = 'openai'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE platform_ai_providers SET adapter = 'openai_compatible' WHERE provider = 'anthropic'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE platform_ai_providers SET adapter = 'anthropic' WHERE provider = 'deepseek'`)).toMatch(G24);
  });

  it('a message is written once and removed only with its archived chat', async () => {
    const m = id();
    await must(h, 'admin', `INSERT INTO ai_messages(id,tenant_id,session_id,seq,role,content) VALUES ('${m}','${T}','${S}',1,'user','[{"type":"text","text":"Profit in November?"}]')`);
    expect(await h.exec('admin', `UPDATE ai_messages SET content = '[]' WHERE id = '${m}'`)).toMatch(G24);
    expect(await h.exec('admin', `DELETE FROM ai_messages WHERE id = '${m}'`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_messages(tenant_id,session_id,seq,role,content) VALUES ('${T}','${S_OTHER}',1,'user','[]')`)).toMatch(G24);
    const archived = id();
    await must(h, 'admin', `INSERT INTO ai_sessions(id,tenant_id,user_id,archived_at) VALUES ('${archived}','${T}','${U}',now());
      INSERT INTO ai_messages(tenant_id,session_id,seq,role,content) VALUES ('${T}','${archived}',1,'user','[]');`);
    expect(await h.exec('admin', `DELETE FROM ai_messages WHERE session_id = '${archived}'`)).toBeNull();
  });

  it('a run starts running, only grows, finishes once and is kept', async () => {
    const run = id();
    expect(await h.exec('admin', `INSERT INTO ai_runs(tenant_id,session_id,agent,principal,started_by,status,finished_at) VALUES ('${T}','${S}','ask_books','user:${U}','${U}','done',now())`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_runs(tenant_id,session_id,agent,principal,started_by) VALUES ('${T}','${S_OTHER}','ask_books','user:${U}','${U}')`)).toMatch(G24);
    await must(h, 'admin', `INSERT INTO ai_runs(id,tenant_id,session_id,agent,principal,started_by) VALUES ('${run}','${T}','${S}','ask_books','user:${U}','${U}')`);
    expect(await h.exec('admin', `INSERT INTO ai_steps(tenant_id,run_id,step_no,kind,tool) VALUES ('${T}','${run}',1,'tool','trial_balance')`)).toBeNull();
    expect(await h.exec('admin', `UPDATE ai_steps SET tool = 'balance_sheet' WHERE run_id = '${run}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE ai_runs SET steps = 1, input_tokens = 900, cost_usd = 0.01 WHERE id = '${run}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE ai_runs SET input_tokens = 100 WHERE id = '${run}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE ai_runs SET started_by = '${U}', agent = 'reconcile' WHERE id = '${run}'`)).toMatch(G24);
    expect(await h.exec('admin', `UPDATE ai_runs SET status = 'done', finished_at = now() WHERE id = '${run}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE ai_runs SET error = 'later' WHERE id = '${run}'`)).toMatch(G24);
    expect(await h.exec('admin', `INSERT INTO ai_steps(tenant_id,run_id,step_no,kind) VALUES ('${T}','${run}',2,'model')`)).toMatch(G24);
    expect(await h.exec('admin', `DELETE FROM ai_runs WHERE id = '${run}'`)).toMatch(G24);
  });

  it('monthly usage only grows', async () => {
    await must(h, 'admin', `INSERT INTO ai_usage_month(tenant_id,month,agent,calls,cost_lkr) VALUES ('${T}','2026-12','ask_books',1,3.20)`);
    expect(await h.exec('admin', `UPDATE ai_usage_month SET calls = 2, cost_lkr = 6.40 WHERE tenant_id = '${T}'`)).toBeNull();
    expect(await h.exec('admin', `UPDATE ai_usage_month SET cost_lkr = 0 WHERE tenant_id = '${T}'`)).toMatch(G24);
    expect(await h.exec('admin', `DELETE FROM ai_usage_month WHERE tenant_id = '${T}'`)).toMatch(G24);
  });

  it('a login outside the company sees none of its AI record', async () => {
    expect(Number(await h.scalar('admin', 'SELECT count(*) FROM ai_sessions'))).toBeGreaterThan(0);
    expect(await h.scalar('app', 'SELECT count(*) FROM ai_sessions')).toBe('0');
    expect(await h.scalar('app', 'SELECT count(*) FROM ai_messages')).toBe('0');
    expect(await h.exec('app', `INSERT INTO ai_sessions(tenant_id,user_id) VALUES ('${T}','${U}')`)).toMatch(/row-level security/);
  });
});
