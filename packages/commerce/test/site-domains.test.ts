import { describe, expect, it } from 'vitest';
import { checkOwnDomain, readHostname } from '../src/site-domains';

const taken = ['bookone.lk', 'app.example.com'];
const host = (typed: string) => {
  const r = checkOwnDomain(typed, taken);
  return r.ok ? r.host : r.message;
};

describe('own web addresses (R3)', () => {
  it('accepts an address, also when a link is pasted', () => {
    expect(host('www.yourbrand.lk')).toBe('www.yourbrand.lk');
    expect(host('  https://Shop.YourBrand.com.lk/products?x=1 ')).toBe('shop.yourbrand.com.lk');
    expect(host('www.brand.co.uk')).toBe('www.brand.co.uk');
  });
  it('asks for www on a bare domain, which cannot carry a CNAME record', () => {
    expect(host('yourbrand.lk')).toMatch(/^Enter www\.yourbrand\.lk\./);
    expect(host('yourbrand.com.lk')).toMatch(/^Enter www\.yourbrand\.com\.lk\./);
  });
  it('refuses BookOne addresses and what is not an address', () => {
    for (const x of ['bookone.lk', 'other-shop.bookone.lk', 'www.app.example.com']) expect(host(x)).toMatch(/BookOne address/);
    for (const x of ['', 'brand', 'www.-x.lk', '10.0.0.1', 'www.brand.lk<script>', 'a b.lk', '*.brand.lk']) expect(host(x)).toMatch(/^Enter a web address/);
    expect(host('www.notbookone.lk')).toBe('www.notbookone.lk');
  });
  it('works only when both the address and its certificate are active', () => {
    expect(readHostname({ id: 'a', status: 'active', ssl: { status: 'active' } })).toMatchObject({ id: 'a', state: 'active', reason: null });
    expect(readHostname({ id: 'a', status: 'active', ssl: { status: 'pending_validation' } })).toMatchObject({ state: 'pending', reason: expect.stringMatching(/certificate is being made/) });
    expect(readHostname({ id: 'a', status: 'pending', ssl: { status: 'initializing' }, ownership_verification: { name: '_cf.www.x.lk', value: 'v' } })).toMatchObject({ state: 'pending', verify: { name: '_cf.www.x.lk', value: 'v' } });
    expect(readHostname({ id: 'a', status: 'pending', verification_errors: ['custom hostname does not CNAME to this zone.'] }).reason).toMatch(/Cloudflare says: custom hostname does not CNAME/);
    expect(readHostname({ id: 'a', status: 'active', ssl: { status: 'validation_timed_out' } })).toMatchObject({ state: 'pending', retry: true });
    expect(readHostname({ id: 'a', status: 'moved', ssl: { status: 'active' } })).toMatchObject({ state: 'failed', reason: expect.stringMatching(/no longer points/) });
    expect(readHostname({ id: 'a', status: 'blocked' })).toMatchObject({ state: 'failed', reason: expect.stringMatching(/does not allow/) });
  });
});
