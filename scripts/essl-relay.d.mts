import type { Server } from 'node:http';

export function createRelay(
  target: string,
  log?: (message: string) => void,
  secret?: string,
): Server;
