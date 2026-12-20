import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const PREFIX = 'enc:v1:';
let cachedKey = null;
let cachedEnvSeed = null;
let ephemeralKey = null;

export function assertProductionVaultKey() {
  if (process.env.NODE_ENV === 'production' && (process.env.INATTEND_SECRET_KEY || '').trim().length < 32) {
    throw new Error('Production requires a persistent INATTEND_SECRET_KEY of at least 32 characters.');
  }
}

function resolveVaultKey() {
  assertProductionVaultKey();
  const envSeed = (process.env.INATTEND_SECRET_KEY || '').trim();
  if (envSeed) {
    if (cachedKey && cachedEnvSeed === envSeed) return cachedKey;
    cachedEnvSeed = envSeed;
    cachedKey = createHash('sha256').update(`inattend-vault-v1:${envSeed}`).digest();
    return cachedKey;
  }
  if (!ephemeralKey) {
    const fallbackSeed = (process.env.INATTEND_SETUP_KEY || '').trim();
    ephemeralKey = fallbackSeed
      ? createHash('sha256').update(`inattend-vault-fallback:${fallbackSeed}`).digest()
      : randomBytes(32);
  }
  return ephemeralKey;
}

export function isEncryptedSecret(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptSecret(plain) {
  if (plain === null || plain === undefined) return '';
  const text = String(plain);
  if (!text) return '';
  if (text.startsWith(PREFIX)) return text;
  const key = resolveVaultKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(stored) {
  if (stored === null || stored === undefined) return '';
  const text = String(stored);
  if (!text) return '';
  if (!text.startsWith(PREFIX)) return text;
  const parts = text.slice(PREFIX.length).split(':');
  if (parts.length !== 3) return '';
  try {
    const key = resolveVaultKey();
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const data = Buffer.from(parts[2], 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
