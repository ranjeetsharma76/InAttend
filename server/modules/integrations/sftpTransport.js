import SftpClient from 'ssh2-sftp-client';
import { decryptSecret } from '../../crypto-vault.js';
import { assertSafeSftpHost, sanitizeRemotePath, verifyHostFingerprint } from './ssrfGuard.js';

const fail = (message, status, code) => Object.assign(new Error(message), { status, code });

function joinRemote(dir, name) {
  const base = sanitizeRemotePath(dir, '/').replace(/\/$/, '');
  const cleanName = String(name || '').replace(/^\/+/, '');
  if (!cleanName || cleanName.includes('..') || cleanName.includes('/')) {
    throw fail(`Invalid remote filename: ${name}`, 400, 'INVALID_FILENAME');
  }
  return `${base}/${cleanName}`;
}

export function createInMemorySftpStore({ hostFingerprint = null } = {}) {
  const files = new Map();
  let archivedCount = 0;
  let activeFingerprint = hostFingerprint;

  return {
    get hostFingerprint() { return activeFingerprint; },
    set hostFingerprint(val) { activeFingerprint = val; },
    files,
    get archivedCount() { return archivedCount; },
    seedFile(dir, name, content, mtimeMs = Date.now()) {
      const path = joinRemote(dir, name);
      const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
      files.set(path, { name, size: buf.length, mtimeMs, content: buf });
    },
    async verifyConnection(conn) {
      await assertSafeSftpHost(conn.host);
      if (conn.known_host_fingerprint && activeFingerprint !== undefined) {
        verifyHostFingerprint(activeFingerprint || 'invalid-host-key', conn.known_host_fingerprint);
      }
      return { ok: true, transport: 'MOCK_SFTP', host: conn.host, port: Number(conn.port || 22) };
    },
    async list(remoteDir) {
      const prefix = `${sanitizeRemotePath(remoteDir, '/').replace(/\/$/, '')}/`;
      const out = [];
      for (const [path, entry] of files.entries()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (rest.includes('/')) continue;
        out.push({ name: entry.name, size: entry.size, modifyTime: entry.mtimeMs, type: '-' });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    async get(remotePath) {
      const clean = sanitizeRemotePath(remotePath);
      const entry = files.get(clean);
      if (!entry) throw fail(`Remote file not found: ${clean}`, 404, 'SFTP_FILE_NOT_FOUND');
      return Buffer.from(entry.content);
    },
    async putAtomic(remoteDir, filename, buffer, { requireReadyMarker = true } = {}) {
      const tmpPath = joinRemote(remoteDir, `${filename}.tmp`);
      const finalPath = joinRemote(remoteDir, filename);
      const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8');
      // Atomic staging: write .tmp -> rename to final -> write .ready
      files.set(tmpPath, { name: `${filename}.tmp`, size: buf.length, mtimeMs: Date.now(), content: buf });
      files.delete(tmpPath);
      files.set(finalPath, { name: filename, size: buf.length, mtimeMs: Date.now(), content: buf });
      if (requireReadyMarker) {
        const readyName = `${filename}.ready`;
        const readyBuf = Buffer.from(`${new Date().toISOString()}\n`, 'utf8');
        files.set(joinRemote(remoteDir, readyName), { name: readyName, size: readyBuf.length, mtimeMs: Date.now(), content: readyBuf });
      }
      return { finalPath, bytes: buf.length };
    },
    async moveToArchive(srcPath, archiveDir, filename) {
      const cleanSrc = sanitizeRemotePath(srcPath);
      const entry = files.get(cleanSrc);
      if (!entry) return false;
      files.delete(cleanSrc);
      files.set(joinRemote(archiveDir, filename), entry);
      archivedCount++;
      return true;
    },
  };
}

export function createSftpTransport(connection, { mockStore } = {}) {
  if (mockStore) {
    return {
      verifyConnection: () => mockStore.verifyConnection(connection),
      list: dir => mockStore.list(dir),
      get: path => mockStore.get(path),
      putAtomic: (dir, file, buf, opts) => mockStore.putAtomic(dir, file, buf, opts),
      moveToArchive: (src, arch, file) => mockStore.moveToArchive(src, arch, file),
    };
  }

  async function withClient(fn) {
    await assertSafeSftpHost(connection.host, { resolveDns: true });
    const secret = decryptSecret(connection.secret_ciphertext || '');
    const client = new SftpClient();
    const connectCfg = {
      host: connection.host,
      port: Number(connection.port || 22),
      username: connection.username,
      readyTimeout: 10000,
      ...(connection.auth_method === 'SSH_KEY' ? { privateKey: secret } : { password: secret }),
      ...(connection.known_host_fingerprint
        ? {
            hostVerifier: (key) => {
              try {
                return verifyHostFingerprint(key, connection.known_host_fingerprint);
              } catch {
                return false;
              }
            },
          }
        : {}),
    };
    await client.connect(connectCfg);
    try {
      return await fn(client);
    } finally {
      await client.end().catch(() => {});
    }
  }

  return {
    verifyConnection: () => withClient(async c => {
      await c.cwd();
      return { ok: true, transport: 'SFTP', host: connection.host, port: Number(connection.port || 22) };
    }),
    list: dir => withClient(c => c.list(sanitizeRemotePath(dir, '/'))),
    get: path => withClient(c => c.get(sanitizeRemotePath(path))),
    putAtomic: (dir, filename, buffer, { requireReadyMarker = true } = {}) => withClient(async c => {
      const cleanDir = sanitizeRemotePath(dir, '/');
      await c.mkdir(cleanDir, true).catch(() => {});
      const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer), 'utf8');
      const tmpPath = joinRemote(cleanDir, `${filename}.tmp`);
      const finalPath = joinRemote(cleanDir, filename);
      await c.put(buf, tmpPath);
      await c.rename(tmpPath, finalPath);
      if (requireReadyMarker) {
        await c.put(Buffer.from(`${new Date().toISOString()}\n`, 'utf8'), joinRemote(cleanDir, `${filename}.ready`));
      }
      return { finalPath, bytes: buf.length };
    }),
    moveToArchive: (srcPath, archiveDir, filename) => withClient(async c => {
      const cleanArch = sanitizeRemotePath(archiveDir, '/archive');
      await c.mkdir(cleanArch, true).catch(() => {});
      await c.rename(sanitizeRemotePath(srcPath), joinRemote(cleanArch, filename));
      return true;
    }),
  };
}
