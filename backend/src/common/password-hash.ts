import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import bcrypt from 'bcrypt';

// OWASP's Argon2id setting: 19 MiB of memory, two passes, one lane.
const MEMORY_KIB = 19_456;
const PASSES = 2;
const LANES = 1;
const SALT_BYTES = 16;
const HASH_BYTES = 32;
const PREFIX = `$argon2id$v=19$m=${MEMORY_KIB},t=${PASSES},p=${LANES}$`;
const ARGON2ID =
  /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;
/** bcrypt read only this much of a password; the password policy still stops here. */
const BCRYPT_MAX_BYTES = 72;

const derive = promisify(argon2);
const encode = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

/** Hashes a new password with Argon2id, in the standard PHC text format. */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(SALT_BYTES);
  const hash = await derive('argon2id', {
    message: password,
    nonce,
    memory: MEMORY_KIB,
    passes: PASSES,
    parallelism: LANES,
    tagLength: HASH_BYTES,
  });
  return `${PREFIX}${encode(nonce)}$${encode(hash)}`;
}

/** Checks a password against an Argon2id hash, or a bcrypt one from before. */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = ARGON2ID.exec(stored);
  if (!parts) return bcrypt.compare(password, stored);
  const [, memory, passes, parallelism, salt, hash] = parts;
  const expected = Buffer.from(hash!, 'base64');
  const actual = await derive('argon2id', {
    message: password,
    nonce: Buffer.from(salt!, 'base64'),
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    tagLength: expected.length,
  });
  return timingSafeEqual(actual, expected);
}

// Nobody's password: hashes of random bytes, one of each kind.
const NO_BCRYPT =
  '$2b$12$OCu78BI.Smn8vTxilcwwDOGaL.xwH.nLf1yqRosqdc.KSRDqS9f/u';
const NO_ARGON2ID =
  '$argon2id$v=19$m=19456,t=2,p=1$r7RWkNhV3xa3fi6OsiK45Q$1pRVw8pIt25UIGKJmokL1mhSH9yhU20ov7bdqrUNv8c';

/**
 * Checks a sign-in. Every wrong one costs one check of each kind, so the wait
 * does not tell which accounts exist or how their password is saved.
 * ponytail: once no bcrypt hashes are left, drop the bcrypt half.
 */
export async function verifyLogin(
  password: string,
  stored: string | undefined,
): Promise<boolean> {
  if (stored && (await verifyPassword(password, stored))) return true;
  const isArgon2id = !!stored && ARGON2ID.test(stored);
  if (!isArgon2id) await verifyPassword(password, NO_ARGON2ID);
  if (!stored || isArgon2id) await verifyPassword(password, NO_BCRYPT);
  return false;
}

/** Whether a password that just matched should be saved again as Argon2id. */
export const needsRehash = (password: string, stored: string) =>
  !stored.startsWith(PREFIX) &&
  // bcrypt ignored anything longer, so what was typed may not be the password.
  Buffer.byteLength(password) <= BCRYPT_MAX_BYTES;
