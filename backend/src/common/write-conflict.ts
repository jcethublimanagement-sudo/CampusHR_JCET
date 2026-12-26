// Serializable transactions abort when two writes race; ask to retry. One that
// fails at COMMIT arrives as the adapter's own error, without a Prisma code.
export const isWriteConflict = (error: unknown) =>
  error instanceof Error &&
  ((error as { code?: string }).code === 'P2034' ||
    /could not serialize|40001|TransactionWriteConflict/.test(String(error)));
