import * as openpgp from 'openpgp';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });
const SAFE_ENV_REF_RE = /^[A-Z][A-Z0-9_]{2,80}$/;

export function validatePrivateKeyRef(refName) {
  const ref = String(refName || '').trim();
  if (!ref) return '';
  if (!SAFE_ENV_REF_RE.test(ref)) {
    throw fail('PGP private key reference must be a valid uppercase environment variable name (e.g. SF_PGP_PRIVATE_KEY).', 400, 'PGP_KEY_REF_INVALID');
  }
  return ref;
}

export async function validatePublicKeyArmored(armored) {
  const text = String(armored || '').trim();
  if (!text) return '';
  try {
    await openpgp.readKey({ armoredKey: text });
    return text;
  } catch {
    throw fail('Invalid OpenPGP armored public key.', 400, 'PGP_PUBLIC_KEY_INVALID');
  }
}

export async function encryptOutboundPgp(plainTextOrBuffer, publicKeyArmored) {
  const armored = String(publicKeyArmored || '').trim();
  if (!armored) {
    throw fail('PGP outbound encryption is enabled, but no armored public key is configured.', 400, 'PGP_PUBLIC_KEY_MISSING');
  }
  let publicKey;
  try {
    publicKey = await openpgp.readKey({ armoredKey: armored });
  } catch {
    throw fail('Configured PGP public key could not be parsed.', 400, 'PGP_PUBLIC_KEY_INVALID');
  }
  const text = Buffer.isBuffer(plainTextOrBuffer)
    ? plainTextOrBuffer.toString('utf8')
    : String(plainTextOrBuffer || '');
  const message = await openpgp.createMessage({ text });
  return openpgp.encrypt({
    message,
    encryptionKeys: publicKey,
    format: 'armored',
  });
}

export async function decryptInboundPgp(cipherTextOrBuffer, { privateKeyArmored, privateKeyRef, passphrase } = {}) {
  let keyText = String(privateKeyArmored || '').trim();
  if (!keyText && privateKeyRef) {
    const validRef = validatePrivateKeyRef(privateKeyRef);
    keyText = String(process.env[validRef] || '').trim();
  }
  if (!keyText) {
    throw fail('PGP decryption requested, but private key is missing from runtime secret store.', 400, 'PGP_PRIVATE_KEY_MISSING');
  }
  let privateKey;
  try {
    privateKey = await openpgp.readPrivateKey({ armoredKey: keyText });
    if (passphrase) {
      privateKey = await openpgp.decryptKey({ privateKey, passphrase });
    }
  } catch {
    throw fail('Configured PGP private key is invalid or locked by passphrase.', 400, 'PGP_PRIVATE_KEY_INVALID');
  }

  const armoredMessage = Buffer.isBuffer(cipherTextOrBuffer)
    ? cipherTextOrBuffer.toString('utf8')
    : String(cipherTextOrBuffer || '');
  try {
    const message = await openpgp.readMessage({ armoredMessage });
    const { data } = await openpgp.decrypt({
      message,
      decryptionKeys: privateKey,
      format: 'utf8',
    });
    return String(data);
  } catch {
    throw fail('Failed to decrypt .csv.pgp payload with the configured private key.', 400, 'PGP_DECRYPT_FAILED');
  }
}
