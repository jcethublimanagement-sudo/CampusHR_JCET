import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { AttendanceService } from './attendance.service.js';

export interface ParsedEsslPunch {
  pin: string;
  timestamp: string;
  punchType: 'IN' | 'OUT' | 'AUTO';
  verificationType: 'FINGERPRINT' | 'FACE' | 'RFID' | 'MANUAL';
}

const RELAY_SECRET_HEADER = 'x-campushr-relay-secret';
const sha256 = (value: string) => createHash('sha256').update(value).digest();
const CONTACT_SAVE_MS = 5 * 60_000;
const ESSL_TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/;

function mapVerifyMode(
  raw: string | undefined,
): 'FINGERPRINT' | 'FACE' | 'RFID' | 'MANUAL' {
  switch (raw?.trim()) {
    case '1':
      return 'FINGERPRINT';
    case '15':
      return 'FACE';
    case '2':
    case '4':
      return 'RFID';
    default:
      return 'MANUAL';
  }
}

function mapPunchStatus(raw: string | undefined): 'IN' | 'OUT' | 'AUTO' {
  // Most eSSL face/fingerprint terminals send status "0" for every scan unless
  // staff explicitly press Check-Out ("1") or OT-Out ("5"). Treating "0" as
  // AUTO lets CampusHR treat the first scan as Check-In and the latest scan as Check-Out.
  switch (raw?.trim()) {
    case '1':
    case '5':
      return 'OUT';
    case '4':
      return 'IN';
    default:
      return 'AUTO';
  }
}

/**
 * Parses ZKTeco / eSSL ADMS ATTLOG plain-text payload.
 * Each line is tab-separated:
 *   <PIN>\t<YYYY-MM-DD HH:MM:SS>\t<Status>\t<VerifyMode>[\t<WorkCode>...]
 * Device timestamps are campus local time (IST, UTC+05:30).
 */
export function parseEsslAttLog(body: string): ParsedEsslPunch[] {
  if (!body) return [];
  const punches: ParsedEsslPunch[] = [];

  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const cols = line.split('\t');
    if (cols.length < 2) continue;

    const pin = cols[0]?.trim();
    const tsMatch = cols[1]?.trim().match(ESSL_TIMESTAMP_RE);
    if (!pin || !tsMatch) continue;

    punches.push({
      pin,
      timestamp: `${tsMatch[1]}T${tsMatch[2]}+05:30`,
      punchType: mapPunchStatus(cols[2]),
      verificationType: mapVerifyMode(cols[3]),
    });
  }

  return punches;
}

export function parseAllowedSerials(raw?: string): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean),
  );
}

/**
 * eSSL / ZKTeco ADMS (ICLOCK) direct cloud-push router.
 * Mounted at `/iclock`:
 *   - GET  /iclock/cdata       -> device handshake & IST realtime configuration
 *   - POST /iclock/cdata       -> receives live ATTLOG punches
 *   - GET  /iclock/getrequest  -> device heartbeat
 *   - POST /iclock/devicecmd   -> device command ack
 */
export function createEsslAdmsRouter(
  attendance: AttendanceService,
  prisma: PrismaClient,
  allowedSerialsRaw?: string,
  relaySecret?: string,
) {
  const allowedSerials = parseAllowedSerials(allowedSerialsRaw);
  const relayDigest = relaySecret ? sha256(relaySecret) : undefined;
  const contactSavedAt = new Map<string, number>();

  /**
   * Notes that a machine reached us. Machines ask every minute, so it is saved
   * at most every five. A failure here must never cost a punch.
   */
  async function noteContact(serialNumber: string) {
    const now = Date.now();
    if (now - (contactSavedAt.get(serialNumber) ?? 0) < CONTACT_SAVE_MS) return;
    contactSavedAt.set(serialNumber, now);
    try {
      const lastContactAt = new Date(now);
      await prisma.biometricDevice.upsert({
        where: { serialNumber },
        update: { lastContactAt },
        create: { serialNumber, lastContactAt },
      });
    } catch (error) {
      contactSavedAt.delete(serialNumber);
      console.error('Could not save the biometric machine contact', error);
    }
  }

  async function verifySerial(
    req: Request,
    res: Response,
  ): Promise<string | null> {
    if (allowedSerials.size === 0) {
      res
        .status(503)
        .type('text/plain')
        .send('eSSL ADMS is not configured (set ESSL_ALLOWED_SNS).');
      return null;
    }
    if (
      relayDigest &&
      !timingSafeEqual(sha256(req.get(RELAY_SECRET_HEADER) ?? ''), relayDigest)
    ) {
      res
        .status(403)
        .type('text/plain')
        .send('Relay secret is missing or wrong (check ESSL_RELAY_SECRET).');
      return null;
    }
    const sn = String(req.query.SN ?? req.query.sn ?? '')
      .trim()
      .toUpperCase();
    if (!sn || !allowedSerials.has(sn)) {
      res.status(403).type('text/plain').send('Unauthorized device serial.');
      return null;
    }
    await noteContact(sn);
    return sn;
  }

  const router = Router();
  router.use(express.text({ type: '*/*', limit: '1mb' }));

  // 1. Device handshake / option pull
  router.get('/cdata', async (req, res) => {
    const sn = await verifySerial(req, res);
    if (!sn) return;

    const reply = [
      `GET OPTION FROM: ${sn}`,
      'ATTLOGStamp=0',
      'OPERLOGStamp=9999',
      'ATTPHOTOStamp=9999',
      'ErrorDelay=60',
      'Delay=60',
      'TransTimes=00:00;14:05',
      'TransInterval=1',
      'TransFlag=TransData AttLog',
      'TimeZone=330',
      'Realtime=1',
      'Encrypt=None',
    ].join('\n');

    res.status(200).type('text/plain').send(`${reply}\n`);
  });

  // 2. Live punch ingestion
  router.post('/cdata', async (req, res, next) => {
    try {
      const sn = await verifySerial(req, res);
      if (!sn) return;

      const table = String(req.query.table ?? '')
        .trim()
        .toUpperCase();
      if (table && table !== 'ATTLOG') {
        res.status(200).type('text/plain').send('OK');
        return;
      }

      const rawBody = typeof req.body === 'string' ? req.body : '';
      const parsed = parseEsslAttLog(rawBody);
      if (parsed.length === 0) {
        res.status(200).type('text/plain').send('OK: 0');
        return;
      }

      // Resolve device PINs to CampusHR employeeCodes (matching biometricPin or employeeCode)
      const uniquePins = [...new Set(parsed.map((p) => p.pin))];
      const upperPins = uniquePins.map((p) => p.toUpperCase());

      const employees = await prisma.employee.findMany({
        where: {
          status: 'ACTIVE',
          OR: [
            { biometricPin: { in: uniquePins } },
            { employeeCode: { in: upperPins } },
          ],
        },
        select: { employeeCode: true, biometricPin: true },
      });

      const codeByPin = new Map<string, string>();
      for (const emp of employees) {
        if (emp.biometricPin) {
          codeByPin.set(emp.biometricPin, emp.employeeCode);
        }
        codeByPin.set(emp.employeeCode.toUpperCase(), emp.employeeCode);
      }

      const deviceId = `ESSL:${sn}`;
      const punches = parsed.map((p) => ({
        employeeCode:
          codeByPin.get(p.pin) ??
          codeByPin.get(p.pin.toUpperCase()) ??
          p.pin.toUpperCase(),
        timestamp: p.timestamp,
        punchType: p.punchType,
        deviceId,
        verificationType: p.verificationType,
      }));

      const { outsideDatesCount, unmatchedCodes } =
        await attendance.syncBiometricPunches({
          deviceId,
          location: `eSSL ADMS (${sn})`,
          punches,
        });
      if (outsideDatesCount)
        console.warn(
          `Skipped ${outsideDatesCount} scans from ${sn}: dated in the future or before attendance starts. Check the machine's clock.`,
        );

      if (unmatchedCodes.length)
        console.warn(
          `Skipped scans from ${sn}: no active employee has PIN ${unmatchedCodes.join(', ')}. Add the PIN to the employee's record.`,
        );

      res.status(200).type('text/plain').send(`OK: ${punches.length}`);
    } catch (err) {
      next(err);
    }
  });

  // 3. Heartbeat & command ack
  router.get('/getrequest', async (req, res) => {
    const sn = await verifySerial(req, res);
    if (!sn) return;
    res.status(200).type('text/plain').send('OK');
  });

  router.post('/devicecmd', async (req, res) => {
    const sn = await verifySerial(req, res);
    if (!sn) return;
    res.status(200).type('text/plain').send('OK');
  });

  return router;
}
