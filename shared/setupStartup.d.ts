export function isMssqlStartupReady(status: {
  dbProvider?: string;
  setupRequired?: boolean;
  setupRecoveryRequired?: boolean;
} | null | undefined): boolean;
