# Environment variables

`backend/src/config/env.ts` checks the backend values when the API starts. A wrong
value stops the API and names the variable. Never commit secrets.

## Backend

Required:

- `NODE_ENV`: `development`, `test` or `production` (Vercel sets it; production uses
  Secure cookies)
- `DATABASE_URL`: PostgreSQL URL
- `JWT_ACCESS_SECRET`: 32+ characters
- `CORS_ORIGIN`: the web app's address

Optional. Leave out what you don't use; most of them refuse an empty value.

| Variable                                                    | Purpose                                                                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `PORT`                                                      | Local port (4000)                                                                                         |
| `CRON_SECRET`                                               | 16+ characters. Without it the daily job does not run: no HR reminders, no leave-policy copy, no clean-up |
| `RESEND_API_KEY`, `RESEND_FROM`                             | Email: reset codes, sign-up codes, alerts and password change notices                                     |
| `PASSWORD_RESET_ENABLED`                                    | On by itself when `RESEND_API_KEY` is set; `false` turns it off                                           |
| `PASSWORD_RESET_DAILY_LIMIT`                                | Reset emails a day (80). Sign-ups may use 90% of it in all and 80% from one network, resets 90% from one  |
| `PASSWORD_RESET_SCRIPT_URL`, `PASSWORD_RESET_SCRIPT_SECRET` | Gmail script for reset and sign-up codes while `RESEND_API_KEY` is not set                                |
| `SIGNUP_ENABLED`                                            | `false` closes the Create account page; otherwise it is open when `RESEND_API_KEY` or the script is set   |
| `ESSL_ALLOWED_SNS`                                          | Serial numbers of the eSSL machines, separated by commas                                                  |
| `ESSL_RELAY_SECRET`                                         | 16+ characters, shared with the relay computer                                                            |
| `BIOMETRIC_SYNC_SECRET`                                     | 8+ characters. Key for `/attendance/biometric/sync`                                                       |
| `MIN_MOBILE_VERSION`, `MOBILE_APK_URL`                      | Oldest Android app allowed, and its Google Play listing                                                   |
| `PUSH_ENABLED`, `EXPO_PROJECT_ID`, `EXPO_ACCESS_TOKEN`      | Push. Ignored on Vercel, which has no worker                                                              |

Only for `npm run db:seed`: `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, and for a
disposable local database `SEED_ALLOW_DEMO` and `SEED_DEMO_PASSWORD`.

## Relay computer

- `ESSL_RELAY_SECRET`: the same value as on the server

## Frontend

- `VITE_API_URL`: `/api/v1` in production; read when the web app is built

## Mobile

- `EXPO_PUBLIC_API_URL`: read when the app is built
- `EXPO_PUBLIC_EXPO_PROJECT_ID`: signed builds only

`VITE_*` and `EXPO_PUBLIC_*` values are public. Never put a secret in them.
