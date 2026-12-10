import { OAuth2Client } from 'google-auth-library';
import { randomBytes, randomUUID } from 'node:crypto';
import { requireAdmin } from './_admin.js';
import { getSql, initDb } from './_db.js';
import { normalizeCode } from './_referral.js';
import {
  activeCustomerId, closeCustomerSession, customerProfile, customerToken,
  equalSecrets, hashPassword, initCustomerAuth, openCustomerSession, verifyPassword
} from './_customer-auth.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const attemptWindow = 15 * 60 * 1000;
const attempts = new Map();

function allowAttempt(req, email) {
  const now = Date.now();
  const ip = String(req.headers?.['x-vercel-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0];
  const source = ip.trim().slice(0, 80) || 'unknown';
  const keys = [[`source:${source}`, 40], [`account:${source}\0${email}`, 8]];
  for (const [id, value] of attempts) {
    if (now >= value.expires || attempts.size >= 2000) attempts.delete(id);
    else break;
  }
  if (keys.some(([key, limit]) => (attempts.get(key)?.count ?? 0) >= limit)) return false;
  for (const [key] of keys) {
    const current = attempts.get(key);
    if (current) current.count += 1;
    else attempts.set(key, { count: 1, expires: now + attemptWindow });
  }
  return true;
}

function fail(res, status, msg) {
  return res.status(status).json({ ok: false, msg });
}

function allowedOrigin(req) {
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers?.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers?.host; }
  catch { return false; }
}

async function userById(sql, id) {
  const [row] = await sql`SELECT id,name,email,phone,referral_code,credits,orders
    FROM users WHERE id = ${id}`;
  return row ? customerProfile(row) : null;
}

const googleClientId = '798376145681-q8pjqll2osee73akc8h7lmhboa9hi02e.apps.googleusercontent.com';
const google = new OAuth2Client(googleClientId);
const googleNonceCookie = '__Host-asm_google_nonce';

async function googleLogin(sqlClient, init, req, res, credential) {
  const nonce = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(googleNonceCookie + '='))?.slice(googleNonceCookie.length + 1);
  if (!nonce || typeof credential !== 'string' || credential.length > 8192) {
    return fail(res, 400, 'Reopen Google Sign-In and try again.');
  }
  let profile;
  try {
    profile = (await google.verifyIdToken({ idToken: credential, audience: googleClientId })).getPayload();
  } catch {
    return fail(res, 401, 'Google could not verify this login.');
  }
  if (!profile?.email_verified || !EMAIL.test(profile.email || '') || !profile.sub ||
      !equalSecrets(profile.nonce, nonce)) return fail(res, 401, 'Google could not verify this login.');

  const sql = sqlClient();
  await init(sql);
  await initCustomerAuth(sql);
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS google_subject TEXT`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS users_google_subject_unique ON users (google_subject)`;
  const [linked] = await sql`SELECT id,name,email,phone,referral_code,credits,orders
    FROM users WHERE google_subject = ${profile.sub}`;
  let row = linked;
  if (!row) {
    const email = profile.email.toLowerCase();
    const existing = await sql`SELECT id FROM users WHERE LOWER(email) = ${email} LIMIT 2`;
    if (existing.length) {
      const activeId = await activeCustomerId(sql, req);
      if (existing.length !== 1) {
        return fail(res, 409, 'This email matches multiple ASM accounts. Contact support to connect Google.');
      }
      if (activeId !== existing[0].id) {
        return res.status(409).json({
          ok: false, code: 'google_link_password_required', email,
          msg: 'This Google email already has an ASM account. Enter your ASM password to link it.',
        });
      }
      [row] = await sql`UPDATE users SET google_subject = ${profile.sub}
        WHERE id = ${activeId} AND google_subject IS NULL
        RETURNING id,name,email,phone,referral_code,credits,orders`;
    } else {
      const name = String(profile.name || email.split('@')[0]).slice(0, 100);
      const code = 'REF-' + randomBytes(8).toString('hex').toUpperCase();
      [row] = await sql`INSERT INTO users (id,name,email,google_subject,referral_code,credits,orders)
        VALUES (${randomUUID()},${name},${email},${profile.sub},${code},0,0)
        ON CONFLICT DO NOTHING RETURNING id,name,email,phone,referral_code,credits,orders`;
    }
  }
  if (!row) return fail(res, 409, 'Account changed. Open Google Sign-In again.');
  await openCustomerSession(sql, req, res, row.id, profile.email.toLowerCase());
  const session = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(Array.isArray(session) ? session : [session]), googleNonceCookie + '=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0']);
  return res.status(200).json({ ok: true, user: customerProfile(row) });
}

async function register(sql, req, res, body, email) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (name.length < 2 || name.length > 100 || !/^[+\d(). -]{6,25}$/.test(phone) ||
      !/^\d{6,15}$/.test(phone.replace(/\D/g, '')) || body.password.length < 8 || body.password.length > 256) {
    return fail(res, 400, 'Enter your name, valid phone number and a password of 8–256 characters.');
  }
  const normalized = email.toLowerCase();
  const [existing] = await sql`SELECT id FROM users WHERE LOWER(email) = ${normalized} LIMIT 1`;
  if (existing) return fail(res, 409, 'Email already registered.');
  const passwordHash = await hashPassword(body.password);
  const id = randomUUID();
  const referralCode = 'REF-' + randomBytes(8).toString('hex').toUpperCase();
  const [row] = await sql`INSERT INTO users (id,name,email,password_hash,phone,referral_code,credits,orders)
    VALUES (${id},${name},${normalized},${passwordHash},${phone},${referralCode},0,0)
    ON CONFLICT (email) DO NOTHING RETURNING id,name,email,phone,referral_code,credits,orders`;
  if (!row) return fail(res, 409, 'Email already registered.');
  await openCustomerSession(sql, req, res, id);
  return res.status(200).json({ ok: true, user: customerProfile(row) });
}

async function login(sql, req, res, email, password) {
  const rows = await sql`SELECT id,name,email,phone,referral_code,credits,orders,password,password_hash
    FROM users WHERE LOWER(email) = ${email.toLowerCase()}
    ORDER BY (email = ${email}) DESC, id LIMIT 2`;
  let row = rows.find(entry => entry.email === email) ?? (rows.length === 1 ? rows[0] : null);
  if (!row) return fail(res, 401, 'Invalid credentials.');

  if (row.password_hash) {
    if (!(await verifyPassword(password, row.password_hash))) return fail(res, 401, 'Invalid credentials.');
  } else {
    if (!equalSecrets(password, row.password)) return fail(res, 401, 'Invalid credentials.');
    const passwordHash = await hashPassword(password);
    const [migrated] = await sql`UPDATE users SET password_hash = ${passwordHash}, password = NULL
      WHERE id = ${row.id} AND password_hash IS NULL AND password = ${row.password} RETURNING id`;
    if (!migrated) {
      const [updated] = await sql`SELECT id,name,email,phone,referral_code,credits,orders,password_hash
        FROM users WHERE id = ${row.id}`;
      if (!updated || !(await verifyPassword(password, updated.password_hash))) {
        return fail(res, 401, 'Invalid credentials.');
      }
      row = updated;
    }
  }

  await openCustomerSession(sql, req, res, row.id);
  return res.status(200).json({ ok: true, user: customerProfile(row) });
}

export function makeUsersHandler({ sqlClient = getSql, init = initDb } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const { code, id, action } = req.query || {};
    try {
      if (req.method === 'GET') {
        if (action === 'session') {
          if (!customerToken(req)) return res.status(200).json({ ok: true, user: null });
          const sql = sqlClient();
          await init(sql);
          const sessionId = await activeCustomerId(sql, req);
          return res.status(200).json({ ok: true, user: sessionId ? await userById(sql, sessionId) : null });
        }
        if (typeof code === 'string' && code) {
          const normalized = normalizeCode(code);
          if (!/^REF-[A-Z0-9]{1,30}$/.test(normalized)) return fail(res, 404, 'Referral code unavailable.');
          const sql = sqlClient();
          await init(sql);
          const [row] = await sql`SELECT 1 FROM users WHERE UPPER(referral_code) = ${normalized} LIMIT 1`;
          if (!row) return fail(res, 404, 'Referral code unavailable.');
          return res.status(200).json({ ok: true, eligible: true });
        }
        if (!requireAdmin(req, res)) return;
        const sql = sqlClient();
        await init(sql);
        if (typeof id === 'string' && id) {
          const user = await userById(sql, id);
          return user ? res.status(200).json({ ok: true, user }) : fail(res, 404, 'Account unavailable.');
        }
        const rows = await sql`SELECT id,name,email,phone,referral_code,credits,orders,created_at
          FROM users ORDER BY created_at DESC`;
        return res.status(200).json(rows.map(row => ({ ...customerProfile(row), date: row.created_at })));
      }

      if (req.method !== 'POST') {
        res.setHeader('Allow', 'GET, POST');
        return fail(res, 405, 'Method not allowed.');
      }
      if (!allowedOrigin(req)) return fail(res, 403, 'Use the account form on this site.');
      const body = req.body && !Array.isArray(req.body) && typeof req.body === 'object' ? req.body : {};
      if (body.action === 'google-start' || body.action === 'google') {
        if (!allowAttempt(req, 'google')) return fail(res, 429, 'Too many attempts. Try again later.');
        if (body.action === 'google') return await googleLogin(sqlClient, init, req, res, body.credential);
        const nonce = randomBytes(24).toString('hex');
        res.setHeader('Set-Cookie', googleNonceCookie + '=' + nonce + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300');
        return res.status(200).json({ ok: true, clientId: googleClientId, nonce });
      }
      if (body.action === 'logout') {
        const sql = customerToken(req) ? sqlClient() : null;
        if (sql) {
          await init(sql);
          await initCustomerAuth(sql);
        }
        await closeCustomerSession(sql, req, res);
        return res.status(200).json({ ok: true });
      }
      if (!['login', 'register'].includes(body.action)) return fail(res, 400, 'Unknown account action.');
      const email = typeof body.email === 'string' ? body.email.trim() : '';
      if (!EMAIL.test(email) || email.length > 254 || typeof body.password !== 'string'
          || !body.password.length || Buffer.byteLength(body.password, 'utf8') > 4096) {
        return fail(res, 400, 'Enter a valid email address and password.');
      }
      if (!allowAttempt(req, email.toLowerCase())) {
        res.setHeader('Retry-After', '900');
        return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
      }
      const sql = sqlClient();
      await init(sql);
      await initCustomerAuth(sql);
      return body.action === 'register'
        ? await register(sql, req, res, body, email)
        : await login(sql, req, res, email, body.password);
    } catch (error) {
      console.error('ASM account request failed:', error?.code || error?.name);
      return fail(res, 503, 'Account services are temporarily unavailable. Try again later.');
    }
  };
}

export default makeUsersHandler();
