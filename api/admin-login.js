import { adminConfigured, acceptPassword, startAdminSession } from './_admin.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  if (!adminConfigured()) return res.status(503).json({ ok: false, msg: 'Admin sign-in is temporarily unavailable' });
  if (!acceptPassword(req.body?.password)) return res.status(401).json({ ok: false, msg: 'Wrong password' });
  startAdminSession(res);
  return res.status(200).json({ ok: true });
}
