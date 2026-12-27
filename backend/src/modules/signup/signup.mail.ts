// Sign-up emails through the Google script, for a site without a Resend domain.
import { randomUUID } from 'node:crypto';
import { sendRelayMail } from '../auth/password-reset.mail.js';
import type { EmailService } from '../email/email.service.js';

/** The part of the email service that sign-up uses. */
export type SignupMailer = Pick<
  EmailService,
  'isConfigured' | 'sendCode' | 'sendNotification'
>;

const TTL_MS = 10 * 60 * 1000;

export function createRelaySignupMailer(
  url: string | undefined,
  secret: string | undefined,
  appOrigin: string,
): SignupMailer {
  async function send(mail: {
    action: string;
    to: string;
    otp?: string;
    title?: string;
    body?: string;
  }) {
    if (!url || !secret) throw new Error('The Google script is not set up.');
    const requestId = randomUUID();
    const issuedAt = Date.now();
    await sendRelayMail(url, secret, {
      ...mail,
      requestId,
      issuedAt,
      expiresAt: issuedAt + TTL_MS,
    });
    return { id: requestId };
  }
  return {
    isConfigured: () => Boolean(url && secret),
    // The script has its own fixed wording for codes.
    sendCode: (to, otp) => send({ action: 'signup-code', to, otp }),
    sendNotification: (to, title, body, link) =>
      send({
        action: 'signup-decision',
        to,
        title,
        body: link ? `${body}\n\n${new URL(link, appOrigin).href}` : body,
      }),
  };
}
