import type { Socket } from 'node:net';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Client, ClientBase } from 'pg';
import { PrismaClient } from '../generated/prisma/client.js';

// Below the app's 20-second limit, so people get an answer rather than a wait.
// It also ends a wait for a lock: that looks the same from here, and the change
// is undone.
const DATABASE_SILENCE_MS = 15_000;

export function createPrismaClient(
  databaseUrl: string,
  max = process.env.NODE_ENV === 'test' ? 1 : 2,
  silenceMs = DATABASE_SILENCE_MS,
) {
  return new PrismaClient({
    // Every serverless instance holds its own pool against Railway's Postgres
    // (default 100 connections), so keep each instance small (2 in prod) and
    // serialize (1) against single-session in-memory PGlite in tests.
    adapter: new PrismaPg({
      connectionString: databaseUrl,
      max,
      idleTimeoutMillis: 10_000,
      // Answer with an error before Vercel stops the function at 30 seconds.
      // This also covers waiting for a free connection behind a long import.
      connectionTimeoutMillis: 10_000,
      // A connection can die without either end being told, and a query on it
      // would wait for ever. Close the connection rather than use pg's
      // query_timeout: that drops an unsent ROLLBACK and puts the connection
      // back in use with its transaction still open.
      onConnect: (client: ClientBase) => {
        // Set here because TLS replaces the socket while connecting.
        const socket = (client as Client).connection.stream as Socket;
        socket.setTimeout(silenceMs, () =>
          socket.destroy(
            new Error(`The database did not answer in ${silenceMs} ms`),
          ),
        );
      },
    }),
  });
}
