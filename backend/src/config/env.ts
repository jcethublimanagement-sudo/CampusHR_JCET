import { z } from 'zod';

export const envSchema = z
  .object({
    // Required: production sets Secure cookies, so a forgotten value must not
    // silently fall back to development.
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z
      .url()
      .refine((url) => /^postgres(ql)?:\/\//.test(url), 'Use a PostgreSQL URL'),
    // Signs access tokens. Refresh tokens are random values stored hashed in the
    // database, so they need no signing secret.
    JWT_ACCESS_SECRET: z.string().min(32),
    CORS_ORIGIN: z.url(),
    PASSWORD_RESET_ENABLED: z.enum(['true', 'false']).optional(),
    PASSWORD_RESET_SCRIPT_URL: z
      .url()
      .refine((value) => {
        const u = new URL(value);
        return (
          u.protocol === 'https:' &&
          u.hostname === 'script.google.com' &&
          /^\/macros\/s\/[\w-]+\/exec$/.test(u.pathname) &&
          !u.search &&
          !u.hash &&
          !u.username &&
          !u.password
        );
      }, 'Use the Google Apps Script /exec URL')
      .optional(),
    PASSWORD_RESET_SCRIPT_SECRET: z.string().min(32).optional(),
    PASSWORD_RESET_DAILY_LIMIT: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(80),
    RESEND_API_KEY: z.string().min(1).optional(),
    RESEND_FROM: z
      .string()
      .min(1)
      .optional()
      .default('CampusHR JCET <onboarding@resend.dev>'),
    // College code asked for on the Create account page. Sign-up is off until
    // this and either RESEND_API_KEY or the Google script are set.
    SIGNUP_CODE: z
      .string()
      .trim()
      .regex(/^(.{8,})?$/, 'Use at least 8 characters, or leave it empty')
      .optional(),
    PUSH_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    EXPO_PROJECT_ID: z.uuid().optional(),
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    BIOMETRIC_SYNC_SECRET: z.string().min(8).optional(),
    // Comma-separated allowlist of eSSL/ZKTeco ADMS device serial numbers (SN).
    // Leave unset to keep /iclock/* disabled.
    ESSL_ALLOWED_SNS: z.string().trim().optional(),
    // Sent by scripts/essl-relay.mjs as a header. When set, /iclock/* refuses
    // every request without it, so a known serial number is not enough.
    ESSL_RELAY_SECRET: z
      .string()
      .trim()
      .regex(
        /^([!-~]{16,})?$/,
        'Use at least 16 characters without spaces, or leave it empty',
      )
      .optional(),
    // Authorizes Vercel daily maintenance cron (`GET /api/v1/cron/cleanup`).
    CRON_SECRET: z.string().min(16).optional(),
    MIN_MOBILE_VERSION: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .default('1.0.0'),
    MOBILE_APK_URL: z
      .url()
      .refine((url) => url.startsWith('https://'), 'Use an HTTPS APK URL')
      .optional(),
  })
  .transform((env) => ({
    ...env,
    // Auto-enable email password reset when RESEND_API_KEY is configured,
    // unless explicitly disabled with PASSWORD_RESET_ENABLED=false.
    PASSWORD_RESET_ENABLED:
      env.PASSWORD_RESET_ENABLED === 'true' ||
      (env.PASSWORD_RESET_ENABLED === undefined && Boolean(env.RESEND_API_KEY)),
  }))
  .refine(
    (env) =>
      !env.PASSWORD_RESET_ENABLED ||
      !!env.RESEND_API_KEY ||
      !!(env.PASSWORD_RESET_SCRIPT_URL && env.PASSWORD_RESET_SCRIPT_SECRET),
    {
      message: 'Email reset needs RESEND_API_KEY or script URL and secret.',
      path: ['PASSWORD_RESET_SCRIPT_SECRET'],
    },
  )
  .refine((env) => !env.PUSH_ENABLED || !!env.EXPO_PROJECT_ID, {
    path: ['EXPO_PROJECT_ID'],
    message: 'Required when push is enabled.',
  });

export type Env = z.infer<typeof envSchema>;
