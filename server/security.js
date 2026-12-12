import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export function validatePassword(password) {
  return typeof password === 'string' && password.length >= 12 && password.length <= 256 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
}
export function hashPassword(password) { const salt=randomBytes(16); const hash=scryptSync(password,salt,64); return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`; }
export function verifyPassword(password, encoded) { try { const [kind,salt,expected]=encoded.split('$'); if(kind!=='scrypt'||!salt||!expected)return false; const a=scryptSync(password,Buffer.from(salt,'hex'),64),b=Buffer.from(expected,'hex'); return a.length===b.length && timingSafeEqual(a,b); } catch{return false} }
export const newToken=()=>randomBytes(32).toString('base64url');
export const tokenHash=token=>createHash('sha256').update(token).digest('hex');
export function safeEqual(a,b) { if(typeof a!=='string'||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length && timingSafeEqual(x,y); }
