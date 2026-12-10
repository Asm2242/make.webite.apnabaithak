import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const COOKIE = '__Host-asm_customer';
const MAX_AGE = 30 * 24 * 3600;
const HASH = /^scrypt-v1\$([a-f0-9]{32})\$([a-f0-9]{128})$/;
let schema;

function digest(value) {
  return createHash('sha256').update(value).digest();
}

export function equalSecrets(left, right) {
  return typeof left === 'string' && typeof right === 'string'
    && timingSafeEqual(digest(left), digest(right));
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64, COST);
  return `scrypt-v1$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export async function verifyPassword(password, saved) {
  const parts = typeof saved === 'string' && saved.match(HASH);
  if (!parts) return false;
  const hash = await derive(password, Buffer.from(parts[1], 'hex'), 64, COST);
  return timingSafeEqual(hash, Buffer.from(parts[2], 'hex'));
}

export function initCustomerAuth(sql) {
  schema ||= (async () => {
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT`;
    await sql`CREATE TABLE IF NOT EXISTS asm_customer_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      verified_google_email TEXT
    )`;
    await sql`ALTER TABLE asm_customer_sessions ADD COLUMN IF NOT EXISTS verified_google_email TEXT`;
  })().catch(error => {
    schema = undefined;
    throw error;
  });
  return schema;
}

export function customerToken(req) {
  const cookie = String(req.headers?.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(COOKIE + '='));
  const raw = cookie?.slice(COOKIE.length + 1) || '';
  return /^[a-f0-9]{64}$/.test(raw) ? digest(raw).toString('hex') : null;
}

function setCookie(res, token, age, expiresAt) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${age}; Expires=${expiresAt.toUTCString()}; HttpOnly; Secure; SameSite=Lax`);
}

export async function openCustomerSession(sql, req, res, userId, verifiedGoogleEmail = null) {
  const token = randomBytes(32).toString('hex');
  const hash = digest(token).toString('hex');
  const previous = customerToken(req);
  const expiresAt = new Date(Date.now() + MAX_AGE * 1000);
  await sql`WITH expired AS (
    DELETE FROM asm_customer_sessions WHERE expires_at <= NOW() OR token_hash = ${previous}
  )
  INSERT INTO asm_customer_sessions (token_hash, user_id, expires_at, verified_google_email)
  VALUES (${hash}, ${userId}, ${expiresAt.toISOString()}, ${verifiedGoogleEmail})`;
  setCookie(res, token, MAX_AGE, expiresAt);
}

export async function closeCustomerSession(sql, req, res) {
  const token = customerToken(req);
  if (token) await sql`DELETE FROM asm_customer_sessions WHERE token_hash = ${token}`;
  setCookie(res, '', 0, new Date(0));
}

export async function activeCustomerId(sql, req) {
  const token = customerToken(req);
  if (!token) return null;
  await initCustomerAuth(sql);
  const [session] = await sql`SELECT user_id FROM asm_customer_sessions
    WHERE token_hash = ${token} AND expires_at > NOW() LIMIT 1`;
  return session?.user_id ?? null;
}

export async function activeGoogleCustomer(sql, req) {
  const token = customerToken(req);
  if (!token) return null;
  await initCustomerAuth(sql);
  const [session] = await sql`SELECT user_id, verified_google_email FROM asm_customer_sessions
    WHERE token_hash=${token} AND expires_at>NOW() AND verified_google_email IS NOT NULL LIMIT 1`;
  return session ?? null;
}

export function customerProfile(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    referralCode: row.referral_code,
    credits: row.credits,
    orders: row.orders
  };
}
