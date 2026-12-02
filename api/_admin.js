import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const COOKIE = '__Host-asm_admin';
const TTL = 8 * 60 * 60;

function equal(a, b) {
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

function sign(payload) {
  return createHmac('sha256', process.env.ASM_ADMIN_SESSION_KEY).update(payload).digest('base64url');
}

export function adminConfigured() {
  return Boolean(process.env.ASM_ADMIN_PASSWORD && process.env.ASM_ADMIN_SESSION_KEY);
}

export function acceptPassword(password) {
  return adminConfigured() && typeof password === 'string' && password.length <= 256 &&
    equal(password, process.env.ASM_ADMIN_PASSWORD);
}

export function startAdminSession(res) {
  const expires = Math.floor(Date.now() / 1000) + TTL;
  const payload = `${expires}.${randomBytes(16).toString('hex')}`;
  res.setHeader('Set-Cookie', `${COOKIE}=${payload}.${sign(payload)}; Path=/; Max-Age=${TTL}; HttpOnly; Secure; SameSite=Strict`);
}

export function requireAdmin(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const token = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
  if (adminConfigured() && /^\d+\.[a-f0-9]{32}\.[\w-]{43}$/.test(token)) {
    const [expires, nonce, signature] = token.split('.');
    if (Number(expires) > Date.now() / 1000 && equal(signature, sign(`${expires}.${nonce}`))) return true;
  }
  res.status(401).json({ ok: false, msg: 'Admin sign-in required' });
  return false;
}
