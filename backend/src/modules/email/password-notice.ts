import type { EmailService } from './email.service.js';

/** Tells someone that their password was changed. */
export type PasswordNotice = (to: string) => void;

const indiaTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

/** Best effort: the change stands even if the email can't be sent. */
export function createPasswordNotice(
  email: EmailService,
  // Keeps the mail send alive after the response (waitUntil on Vercel).
  defer: (work: Promise<unknown>) => void = (work) => void work,
): PasswordNotice {
  return (to) => {
    if (!email.isConfigured()) return;
    defer(
      email
        .sendNotification(
          to,
          'Your password was changed',
          `Your CampusHR password was changed on ${indiaTime.format(new Date())} (India time). If this was not you, contact the college office.`,
        )
        .catch((error: unknown) =>
          console.warn('Password change email was not sent.', error),
        ),
    );
  };
}
