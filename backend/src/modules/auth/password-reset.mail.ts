import { createHmac } from 'node:crypto';
import type { ResetMail } from './password-reset.crypto.js';
import { createEmailService } from '../email/email.service.js';

export async function sendResendResetMail(
  apiKey: string,
  from: string | undefined,
  mail: ResetMail,
) {
  try {
    const service = createEmailService(apiKey, from);
    await service.sendPasswordReset(mail.to, mail.otp);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    throw new Error(
      `Password-reset email delivery via Resend failed: ${message}`,
      { cause: error },
    );
  }
}

interface RelayMail {
  action: string;
  requestId: string;
  to: string;
  issuedAt: number;
  expiresAt: number;
  otp?: string;
  title?: string;
  body?: string;
}

/** Why the Google script did not send, when it says so. */
export class RelayMailError extends Error {
  constructor(readonly reason?: string) {
    super(
      `Email delivery through Google could not be confirmed${reason ? ` (${reason})` : ''}.`,
    );
  }
}

/** One signed email through the Google script (integrations/google-apps-script). */
export async function sendRelayMail(
  url: string,
  secret: string,
  mail: RelayMail,
) {
  try {
    const target = new URL(url);
    if (
      target.protocol !== 'https:' ||
      target.hostname !== 'script.google.com' ||
      !/^\/macros\/s\/[\w-]+\/exec$/.test(target.pathname) ||
      target.search ||
      target.hash ||
      target.username ||
      target.password
    )
      throw new Error();
    const payload = JSON.stringify(mail);
    const signature = createHmac('sha256', secret)
      .update('campushr-mail-v1\n' + payload)
      .digest('hex');
    // Google ContentService uses a response redirect; never forward the payload
    // to a non-Google host, a sign-in page, or another POST destination.
    let response = await fetch(url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload, signature }),
      signal: AbortSignal.timeout(15000),
    });
    if ([301, 302, 303].includes(response.status)) {
      const redirect = new URL(response.headers.get('location') || '');
      if (
        redirect.protocol !== 'https:' ||
        redirect.hostname !== 'script.googleusercontent.com' ||
        redirect.username ||
        redirect.password
      )
        throw new Error();
      response = await fetch(redirect, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
    }
    const result = (await response.json()) as {
      ok?: boolean;
      requestId?: string;
      error?: unknown;
    };
    // The script's own codes only, such as MAIL_LIMIT_REACHED.
    if (typeof result.error === 'string' && /^[A-Z_]{1,40}$/.test(result.error))
      throw new RelayMailError(result.error);
    if (
      !response.ok ||
      result.ok !== true ||
      result.requestId !== mail.requestId
    )
      throw new Error();
  } catch (error) {
    throw error instanceof RelayMailError ? error : new RelayMailError();
  }
}

export const sendResetMail = (url: string, secret: string, mail: ResetMail) =>
  sendRelayMail(url, secret, mail);
