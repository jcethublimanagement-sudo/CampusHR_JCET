import { HttpError } from '../../common/http-error.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** Nobody can own or sign in with an address at this domain. */
const DELETED_EMAIL_DOMAIN = '@deleted.invalid';
export const deletedEmail = (id: string) =>
  `deleted-${id}${DELETED_EMAIL_DOMAIN}`;
export const isAccountDeleted = (employee: { email: string }) =>
  employee.email.endsWith(DELETED_EMAIL_DOMAIN);

/** Nothing may be added to an account again once it is deleted. */
export function assertAccountNotDeleted(employee: { email: string }) {
  if (!isAccountDeleted(employee)) return;
  throw new HttpError(
    409,
    'ACCOUNT_DELETED',
    'This person’s account was deleted, so personal details can no longer be added.',
  );
}

/**
 * Deletes the login and personal details of someone who has left, for good.
 * The login row stays, emptied: their name and work records (leave, attendance,
 * service) must be kept, and other people's records point at it.
 */
export async function deleteLoginAndDetails(
  tx: Prisma.TransactionClient,
  employee: { id: string; email: string },
  unusablePasswordHash: string,
) {
  const employeeId = employee.id;
  const email = deletedEmail(employeeId);
  await tx.employeePersonalDetails.deleteMany({ where: { employeeId } });
  await tx.staffReminder.deleteMany({ where: { employeeId } });
  const user = await tx.user.findUnique({
    where: { employeeId },
    select: { id: true, email: true },
  });
  const emails = [employee.email, ...(user ? [user.email] : [])];
  await tx.accountRequest.deleteMany({ where: { email: { in: emails } } });
  // A candidate added before they signed up themselves is matched by email.
  const candidates = await tx.onboardingCandidate.findMany({
    where: {
      OR: [
        { employeeId },
        { employeeId: null, email: { in: emails, mode: 'insensitive' } },
      ],
    },
    select: { id: true },
  });
  for (const { id } of candidates) {
    await tx.onboardingCandidate.update({
      where: { id },
      data: { email: deletedEmail(id), phone: '' },
    });
  }
  if (!user) return;

  const where = { userId: user.id };
  await tx.user.update({
    where: { id: user.id },
    data: {
      email,
      passwordHash: unusablePasswordHash,
      authVersion: { increment: 1 },
      status: 'INACTIVE',
      lastLoginAt: null,
    },
  });
  await tx.refreshSession.deleteMany({ where });
  await tx.pushDevice.deleteMany({ where });
  await tx.passwordResetChallenge.deleteMany({ where });
  await tx.notification.deleteMany({ where });
  await tx.circularReadReceipt.updateMany({
    where,
    data: { ipAddress: null, userAgent: null },
  });
}
