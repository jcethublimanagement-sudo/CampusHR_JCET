// The link a Super Admin sends to HODs. It only marks a request as coming from
// an HOD; the approver still decides who becomes one.
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { writeAudit } from '../../common/audit.js';
import { HttpError } from '../../common/http-error.js';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { resetKey } from '../auth/password-reset.crypto.js';

// The row of institution_config that holds the link.
const LINK_ID = 'hod-link';
const LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface SavedLink {
  seed: string;
  expiresAt: string;
}

export function createHodLink(prisma: PrismaClient, secret: string) {
  // Only the seed is saved, so a copy of the database can't show the link.
  const tokenOf = (seed: string) => resetKey('hod-link', seed, secret);

  async function read() {
    const row = await prisma.institutionConfig.findUnique({
      where: { id: LINK_ID },
      select: { settings: true },
    });
    const saved = row?.settings as SavedLink | undefined;
    if (!saved || new Date(saved.expiresAt) <= new Date()) return null;
    return { token: tokenOf(saved.seed), expiresAt: saved.expiresAt };
  }

  const audit = (
    tx: Prisma.TransactionClient,
    actorUserId: string,
    action: string,
    ip?: string,
    expiresAt?: string,
  ) =>
    writeAudit(tx, {
      actorUserId,
      action,
      resource: 'InstitutionConfig',
      resourceId: LINK_ID,
      after: expiresAt ? { expiresAt } : undefined,
      ip,
    });

  return {
    read,

    /** A new link. Any earlier one stops working. */
    async create(actorUserId: string, ip?: string) {
      const seed = randomUUID();
      const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
      const change = {
        settings: { seed, expiresAt },
        updatedById: actorUserId,
      };
      await prisma.$transaction(async (tx) => {
        await tx.institutionConfig.upsert({
          where: { id: LINK_ID },
          create: { id: LINK_ID, ...change },
          update: change,
        });
        await audit(tx, actorUserId, 'hod_link.create', ip, expiresAt);
      });
      return { token: tokenOf(seed), expiresAt };
    },

    async turnOff(actorUserId: string, ip?: string) {
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.institutionConfig.deleteMany({
          where: { id: LINK_ID },
        });
        if (count) await audit(tx, actorUserId, 'hod_link.turn_off', ip);
      });
    },

    async requireValid(token: string) {
      const link = await read();
      // Both are SHA-256 in hex; the schema checks the length of `token`.
      if (link && timingSafeEqual(Buffer.from(link.token), Buffer.from(token)))
        return;
      throw new HttpError(
        410,
        'HOD_LINK_EXPIRED',
        'This HOD link has expired or was turned off. Ask the Super Admin for a new one.',
      );
    },
  };
}
