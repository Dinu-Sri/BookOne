import 'server-only';

import { randomBytes } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { organization } from 'better-auth/plugins';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { secondFactorState } from './two-factor';
import { Pool } from 'pg';
import { platformDatabaseUrl } from '@bookone/db';
import { sendAuthEmail } from './email';
import { passwordChangedEmail, resetPasswordEmail, verifyEmail, welcomeEmail, type ReadyEmail } from './email-messages';
import { sessionCookieOptions } from './session-cookie';

const databaseUrl = platformDatabaseUrl();

const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
const authSecret = process.env.BETTER_AUTH_SECRET ?? process.env.AUTH_SECRET ?? randomBytes(32).toString('base64');

/** When Resend is not configured, skip verification emails and allow login without verify. */
const emailDeliveryEnabled = Boolean(process.env.RESEND_API_KEY?.trim());

const baseURL = process.env.BETTER_AUTH_URL ?? process.env.AUTH_URL ?? process.env.APP_URL;

/** Sends without holding up sign-in; a refused message is logged, never thrown into the request. */
function sendInBackground(to: string, email: ReadyEmail): void {
  void sendAuthEmail({ to, ...email }).catch((error: unknown) => {
    console.error(`[email] "${email.subject}" was not sent:`, error instanceof Error ? error.message : error);
  });
}

const sendWelcome = (to: string) => {
  if (emailDeliveryEnabled && baseURL) sendInBackground(to, welcomeEmail(baseURL));
};

const SECOND_FACTOR_GUARDED = [
  '/change-password',
  '/change-email',
  '/set-password',
  '/update-user',
  '/delete-user',
  '/list-sessions',
  '/revoke-session',
  '/revoke-other-sessions',
  '/link-social',
  '/unlink-account',
  '/list-accounts',
  '/organization/',
];

export const auth = betterAuth({
  database: new Pool(databaseUrl ? { connectionString: databaseUrl } : undefined),
  secret: authSecret,
  baseURL,
  // `__Host-` session cookie on https (brand websites R2d): shops on other subdomains cannot plant or overwrite it.
  advanced: sessionCookieOptions(baseURL),
  // Extra hosts that serve this same app (e.g. staging.clossyan.com beside
  // bookone.clossyan.com). Comma-separated origins; empty means baseURL only.
  trustedOrigins: (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  user: {
    modelName: 'auth_users',
  },
  session: {
    modelName: 'auth_sessions',
  },
  account: {
    modelName: 'auth_accounts',
  },
  verification: {
    modelName: 'auth_verifications',
  },
  // Google has already confirmed the address, so there is no confirmation step to welcome them after.
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          if (user.emailVerified) sendWelcome(user.email);
        },
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    // Staging/dev without RESEND_API_KEY: no verification gate (E2E-friendly).
    requireEmailVerification: emailDeliveryEnabled,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      sendInBackground(user.email, resetPasswordEmail(url));
    },
    onPasswordReset: async ({ user }) => {
      sendInBackground(user.email, passwordChangedEmail());
    },
  },
  emailVerification: {
    sendOnSignUp: emailDeliveryEnabled,
    sendOnSignIn: emailDeliveryEnabled,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      if (!emailDeliveryEnabled) {
        console.warn(
          `[auth] RESEND_API_KEY unset — skipped verification email for ${user.email} (requireEmailVerification=false)`,
        );
        return;
      }
      sendInBackground(user.email, verifyEmail(url));
    },
    afterEmailVerification: async (user) => sendWelcome(user.email),
  },
  socialProviders: {
    ...(googleClientId && googleClientSecret
      ? {
          google: {
            clientId: googleClientId,
            clientSecret: googleClientSecret,
            prompt: 'select_account',
          },
        }
      : {}),
  },
  // A session that still owes its two-factor code may only sign out or read itself: no account changes
  // (docs/PARTNER_PROGRAMME_DESIGN.md 19.1).
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (!SECOND_FACTOR_GUARDED.some((prefix) => ctx.path.startsWith(prefix))) return;
      const current = await getSessionFromCtx(ctx);
      if (!current?.session) return;
      if ((await secondFactorState(String(current.user.id), String(current.session.id), false)) === 'needs_code') {
        throw new APIError('FORBIDDEN', { message: 'Enter the code from your authenticator app first.' });
      }
    }),
  },
  plugins: [
    organization({
      schema: {
        organization: {
          modelName: 'auth_organizations',
        },
        member: {
          modelName: 'auth_members',
        },
        invitation: {
          modelName: 'auth_invitations',
        },
      },
    }),
  ],
});
