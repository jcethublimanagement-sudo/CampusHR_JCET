# Backend

Node.js, Express 5, TypeScript, PostgreSQL, Prisma 7, Zod, JWT and Argon2id. In
production it runs as one Vercel function, so there are no workers, live
connections or stored files. See [ARCHITECTURE.md](../shared/ARCHITECTURE.md).

```text
src/
├── handler.ts        What Vercel runs: the app with its environment
├── server.ts         The same app on a local port
├── app.ts            Middleware and routes
├── config/env.ts     Environment checks
├── middleware/       Sign-in, permissions, errors, sign-in limits
├── common/           Audit log, India time, CSV, validation, errors
├── database/         schema.prisma, migrations, seed
└── modules/          One folder per module: routes, service, repository, schema
```

## Rules

- Routes and controllers stay thin; business logic is in services.
- Database access is in repositories or the Prisma layer.
- Validate all input with Zod.
- Check permissions and scope on the server.
- Audit sensitive changes in the same transaction.
