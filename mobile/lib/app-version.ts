import { z } from 'zod';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

const versionPolicySchema = z.object({
  minMobileVersion: z.string().regex(SEMVER_RE),
  downloadUrl: z.string().nullable().optional(),
});

export interface MobileVersionEvaluation {
  outdated: boolean;
  minMobileVersion: string;
  downloadUrl: string | null;
}

function parseSemver(version: string): [number, number, number] | null {
  const match = SEMVER_RE.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareSemver(current: string, minimum: string): -1 | 0 | 1 {
  const a = parseSemver(current) ?? [0, 0, 0];
  const b = parseSemver(minimum) ?? [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    if (a[i]! < b[i]!) return -1;
    if (a[i]! > b[i]!) return 1;
  }
  return 0;
}

/** Google Play apps may only send people to Google Play for an update. */
const PLAY_LISTING =
  'https://play.google.com/store/apps/details?id=in.jcet.campushr';

export function evaluateMobileVersionPolicy(
  currentVersion: string,
  rawPolicy: { minMobileVersion: string; downloadUrl?: string | null },
): MobileVersionEvaluation {
  const policy = versionPolicySchema.parse(rawPolicy);
  return {
    outdated: compareSemver(currentVersion, policy.minMobileVersion) < 0,
    minMobileVersion: policy.minMobileVersion,
    downloadUrl: policy.downloadUrl === PLAY_LISTING ? PLAY_LISTING : null,
  };
}

export async function fetchMobileVersionPolicy(
  apiBaseUrl: string,
  currentVersion: string,
): Promise<MobileVersionEvaluation | null> {
  try {
    const response = await fetch(
      `${apiBaseUrl.replace(/\/+$/, '')}/app-version`,
    );
    if (!response.ok) return null;
    const payload = z
      .object({ data: versionPolicySchema })
      .parse(await response.json());
    return evaluateMobileVersionPolicy(currentVersion, payload.data);
  } catch {
    return null;
  }
}
