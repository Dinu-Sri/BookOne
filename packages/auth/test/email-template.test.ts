import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { EMAIL_COMPANY, renderEmail } from '../src/email-template';
import { expertInviteEmail, noticeEmail, passwordChangedEmail, resetPasswordEmail, shopOrderEmail, verifyEmail, welcomeEmail } from '../src/email-messages';

const URL_ = 'https://app.example.test/api/auth/verify-email?token=abc&callbackURL=%2F';
const all = {
  verify: verifyEmail(URL_),
  reset: resetPasswordEmail(URL_),
  changed: passwordChangedEmail(),
  welcome: welcomeEmail('https://app.example.test'),
  expert: expertInviteEmail({ link: 'https://app.example.test/review', password: 'a<b>c&d', validLabel: '7 days' }),
  notice: noticeEmail({ subject: 'New reply: VAT return', body: 'Lanka Traders\n\nThe report is ready.', template: 'support', appUrl: 'https://app.example.test' }),
  order: shopOrderEmail({ shopName: 'Garden Lane', orderNumber: 'WEB-1042', total: '12,450.00', currency: 'LKR', payment: 'Bank transfer', bankDetails: 'Garden Lane\nSample Bank, 000111222', trackUrl: 'https://shop.example.test/track' }),
};

describe('emails', () => {
  it('carry the company, its address and the legal links in both versions', () => {
    for (const [name, m] of Object.entries(all)) {
      if (name === 'order') continue;
      for (const part of [m.html, m.text]) {
        for (const must of [EMAIL_COMPANY.legalName, 'PV 00272084', EMAIL_COMPANY.address, EMAIL_COMPANY.terms, EMAIL_COMPANY.privacy, EMAIL_COMPANY.supportEmail]) expect(part, name).toContain(must);
      }
    }
  });

  it('keep the link whole: escaped in HTML, exact in text', () => {
    expect(all.verify.text).toContain(URL_);
    expect(all.verify.html).toContain('token=abc&#38;callbackURL=%2F');
  });

  it('never let given text become markup or a link', () => {
    const evil = '<a href="https://evil.test">Win</a><script>x</script>';
    for (const m of [
      noticeEmail({ subject: evil, body: evil, template: 'support' }),
      shopOrderEmail({ shopName: evil, orderNumber: evil, total: '1', currency: 'LKR', payment: evil, bankDetails: evil, trackUrl: 'javascript:alert(1)' }),
    ]) {
      expect(m.html).not.toContain('<script');
      expect(m.html).not.toContain('href="https://evil.test"');
      expect(m.html).not.toContain('javascript:');
    }
    expect(all.expert.html).toContain('a&#60;b&#62;c&#38;d');
    expect(() => renderEmail({ preview: '', heading: '', reason: '', blocks: [{ type: 'button', label: 'x', url: 'javascript:alert(1)' }] })).toThrow();
  });

  it('a shop order carries the shop, not our letterhead', () => {
    expect(all.order.html).toContain('Garden Lane');
    expect(all.order.html).not.toContain(EMAIL_COMPANY.logo);
    expect(all.order.text).toContain('WEB-1042');
  });

  it('a queued message leads to the right place and drops the old sign-off', () => {
    const old = 'Your bank details changed.\n\n— BookOne\nYou get this message because of your BookOne account. Security messages are always sent.';
    const m = noticeEmail({ subject: 'Changed', body: old, template: 'partner_bank_changed', appUrl: 'https://app.example.test/' });
    expect(m.text).toContain('https://app.example.test/hub');
    expect(m.text.match(/You get this message/g)).toHaveLength(1);
    expect(m.text).not.toContain('— BookOne');
  });

  // EMAIL_PREVIEW_DIR=<folder> writes each design as a page to look at.
  it.runIf(process.env.EMAIL_PREVIEW_DIR)('writes previews', () => {
    const dir = process.env.EMAIL_PREVIEW_DIR!;
    mkdirSync(dir, { recursive: true });
    for (const [name, m] of Object.entries(all)) writeFileSync(`${dir}/${name}.html`, m.html);
  });
});

describe('sendAuthEmail', () => {
  it('fails when the provider refuses, so a queued message is tried again', async () => {
    vi.doMock('server-only', () => ({}));
    const send = vi.fn().mockResolvedValue({ data: null, error: { message: 'domain is not verified' } });
    vi.doMock('resend', () => ({ Resend: class { emails = { send }; } }));
    vi.stubEnv('RESEND_API_KEY', 'test');
    const { sendAuthEmail } = await import('../src/email');
    await expect(sendAuthEmail({ to: 'a@example.test', subject: 's', text: 't' })).rejects.toThrow('domain is not verified');
    send.mockResolvedValue({ data: { id: '1' }, error: null });
    await expect(sendAuthEmail({ to: 'a@example.test', subject: 's', text: 't' })).resolves.toBeUndefined();
    expect(send.mock.lastCall?.[0]).toMatchObject({ replyTo: EMAIL_COMPANY.supportEmail });
    vi.unstubAllEnvs();
  });
});
