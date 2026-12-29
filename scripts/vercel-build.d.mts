export declare function assertProductionDatabaseUrl(
  env?: NodeJS.ProcessEnv,
): void;
export declare function assertPolicyDecided(
  env?: NodeJS.ProcessEnv,
  policy?: { contactEmail: string; recordsKeptFor: string | null },
): void;
export declare function runVercelBuild(env?: NodeJS.ProcessEnv): void;
