import { createHash, timingSafeEqual } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

function isRestrictedIpv4(host) {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some(n => n < 0 || n > 255)) return true;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (nums[2] === 0 || nums[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isRestrictedIpv6(ip) {
  const clean = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return isRestrictedIpv4(mapped[1]);
  return (
    clean === '::1' ||
    clean === '::' ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('fe8') ||
    clean.startsWith('fe9') ||
    clean.startsWith('fea') ||
    clean.startsWith('feb') ||
    clean.startsWith('ff') ||
    clean.includes('::ffff:')
  );
}

export function isPrivateOrRestrictedHost(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || /[\s/@:\\?#]/.test(host) && !host.includes(':')) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    return true;
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isRestrictedIpv4(host);
  if (host.includes(':')) return isRestrictedIpv6(host);
  return false;
}

export async function assertSafeSftpHost(rawHost, { resolveDns = false } = {}) {
  const host = String(rawHost || '').trim();
  if (!host) throw fail('SFTP hostname is required.', 400, 'INVALID_HOST');
  if (/[/?#\s@]/.test(host)) {
    throw fail('Enter a clean hostname or IP without URL schemes, paths, or credentials.', 400, 'INVALID_HOST');
  }
  const allowPrivate = process.env.INATTEND_ALLOW_PRIVATE_SFTP === '1';
  if (!allowPrivate && isPrivateOrRestrictedHost(host)) {
    throw fail('Loopback, private RFC1918, and cloud metadata SFTP hosts are blocked by SSRF policy.', 400, 'SSRF_BLOCKED_HOST');
  }
  if (resolveDns && !allowPrivate && !/^\d+\.\d+\.\d+\.\d+$/.test(host) && !host.includes(':')) {
    const addrs = await dnsLookup(host, { all: true, verbatim: true }).catch(() => []);
    for (const a of addrs) {
      if (isPrivateOrRestrictedHost(a.address)) {
        throw fail('Resolved SFTP IP address falls inside a restricted private/metadata range.', 400, 'SSRF_BLOCKED_HOST');
      }
    }
  }
  return host;
}

export function sanitizeRemotePath(rawPath, fallback = '/') {
  const clean = String(rawPath || fallback).trim() || fallback;
  if (clean.includes('..') || clean.includes('\0')) {
    throw fail('Remote SFTP path must not contain parent directory traversal ("..").', 400, 'INVALID_REMOTE_PATH');
  }
  return clean.replace(/\/+/g, '/');
}

export function computeHostKeyFingerprint(keyBuffer) {
  const buf = Buffer.isBuffer(keyBuffer) ? keyBuffer : Buffer.from(String(keyBuffer || ''), 'utf8');
  return `SHA256:${createHash('sha256').update(buf).digest('base64').replace(/=+$/, '')}`;
}

export function verifyHostFingerprint(presentedKeyOrFingerprint, expectedFingerprint) {
  const expected = String(expectedFingerprint || '').trim();
  if (!expected) return true;

  let actual = '';
  if (Buffer.isBuffer(presentedKeyOrFingerprint)) {
    actual = computeHostKeyFingerprint(presentedKeyOrFingerprint);
  } else {
    const s = String(presentedKeyOrFingerprint || '').trim();
    actual = s.startsWith('SHA256:') ? s : computeHostKeyFingerprint(Buffer.from(s, 'utf8'));
  }

  const normExpected = expected.replace(/=+$/, '');
  const normActual = actual.replace(/=+$/, '');
  const a = Buffer.from(normActual, 'utf8');
  const b = Buffer.from(normExpected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw fail(`SSH host key fingerprint mismatch (expected ${expected.slice(0, 24)}…, got ${actual.slice(0, 24)}…).`, 403, 'HOST_KEY_MISMATCH');
  }
  return true;
}
