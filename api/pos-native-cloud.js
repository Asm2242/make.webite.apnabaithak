import { createHash } from 'node:crypto';
import { getSql } from './_db.js';
import { activeCustomerId, activeGoogleCustomer } from './_customer-auth.js';

let schemaPromise;
export function ensureNativeCloud(sql) {
  schemaPromise ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS asm_native_pos_devices (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, code_hash TEXT UNIQUE, expires_at TIMESTAMPTZ NOT NULL,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE, revision BIGINT NOT NULL DEFAULT 0, catalog JSONB)`;
    await sql`ALTER TABLE asm_native_pos_devices
      ADD COLUMN IF NOT EXISTS google_only BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS verified_google_email TEXT`;
    await sql`CREATE TABLE IF NOT EXISTS asm_native_pos_sales (
      device_id TEXT NOT NULL REFERENCES asm_native_pos_devices(id) ON DELETE CASCADE, seq BIGINT NOT NULL,
      receipt JSONB NOT NULL, PRIMARY KEY (device_id,seq))`;
  })().catch(error => { schemaPromise = undefined; throw error; });
  return schemaPromise;
}
const digest = value => createHash('sha256').update(value).digest('hex');
const matches = (value, re) => typeof value === 'string' && re.test(value);
const devicePattern = /^[0-9a-f]{32}$/;
const codePattern = /^[0-9a-f]{32}$/;
const tokenPattern = /^[0-9a-f]{64}$/;
const price = value => Number.isSafeInteger(value) && value >= 0 && value <= 1e14;
const bad = (res, code, message) => res.status(code).json({ ok: false, message });

export function createNativeCloud({ sqlFactory = getSql, account = activeCustomerId, googleAccount = activeGoogleCustomer } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return bad(res, 405, 'Use POST.'); }
    const body = req.body;
    const action = body?.action;
    if (!['start', 'status', 'authorize', 'sync'].includes(action)) return bad(res, 400, 'Unknown request.');
    if (action === 'authorize') {
      if (req.headers.host !== 'www.asmtechnologies.in' || req.headers.origin !== 'https://www.asmtechnologies.in') return bad(res, 403, 'Use the official linking page.');
      if (!matches(body.code, codePattern)) return bad(res, 400, 'Invalid linking code.');
    } else if (!matches(body.device, devicePattern) || !matches(body.token, tokenPattern)) {
      return bad(res, 400, 'Invalid device credentials.');
    }
    try {
      const sql = sqlFactory();
      if (action === 'authorize') {
        await ensureNativeCloud(sql);
        const [pending] = await sql`SELECT google_only FROM asm_native_pos_devices
          WHERE code_hash=${digest(body.code)} AND owner_id IS NULL AND expires_at>NOW()`;
        if (!pending) return bad(res, 404, 'The code expired or was used. Start linking again on your PC.');
        const google = pending.google_only ? await googleAccount(sql, req) : null;
        const owner = pending.google_only ? google?.user_id : await account(sql, req);
        if (!owner) return bad(res, 401, pending.google_only ? 'Use Continue with Google on ASM Technologies before approving this PC.' : 'Sign in to your ASM account first.');
        const [approved] = await sql`UPDATE asm_native_pos_devices
          SET owner_id=${owner}, code_hash=NULL, verified_google_email=${google?.verified_google_email ?? null}
          WHERE code_hash=${digest(body.code)} AND owner_id IS NULL AND expires_at>NOW() RETURNING id`;
        return approved ? res.json({ ok: true }) : bad(res, 404, 'The code expired or was used. Start linking again on your PC.');
      }
      await ensureNativeCloud(sql);
      const { device, token } = body;
      const tokenHash = digest(token);
      if (action === 'start') {
        if (!matches(body.code, codePattern)) return bad(res, 400, 'Invalid linking code.');
        await sql`DELETE FROM asm_native_pos_devices WHERE owner_id IS NULL AND expires_at<=NOW()`;
        const [started] = await sql`INSERT INTO asm_native_pos_devices (id,token_hash,code_hash,expires_at,google_only)
          VALUES (${device},${tokenHash},${digest(body.code)}, NOW()+INTERVAL '10 minutes',${body.googleOnly===true})
          ON CONFLICT DO NOTHING RETURNING id`;
        return started ? res.json({ ok: true }) : bad(res, 409, 'Start linking again to get a new code.');
      }
      const [terminal] = await sql`SELECT owner_id, expires_at>NOW() AS pending FROM asm_native_pos_devices
        WHERE id=${device} AND token_hash=${tokenHash}`;
      if (!terminal || (!terminal.owner_id && !terminal.pending)) return bad(res, 401, 'Link this PC to your ASM account again.');
      if (action === 'status') return res.json({ ok: true, linked: !!terminal.owner_id, ...(body.identify === true && terminal.owner_id ? { owner: terminal.owner_id } : {}) });
      if (!terminal.owner_id) return bad(res, 401, 'Approve this PC from the linking page first.');
      const { sales, catalog, revision } = body;
      if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(sales) || sales.length > 40 ||
          !sales.every(sale => Number.isSafeInteger(sale?.Seq) && sale.Seq > 0 && price(sale.Total) && Array.isArray(sale.Lines) && sale.Lines.length>0) ||
          !catalog || typeof catalog.business !== 'string' || !Array.isArray(catalog.items) ||
          Buffer.byteLength(JSON.stringify({ sales, catalog })) > 850000) return bad(res, 400, 'Invalid sales or stock data.');
      await sql`WITH incoming AS (SELECT (r->>'Seq')::bigint AS seq, r FROM jsonb_array_elements(${JSON.stringify(sales)}::jsonb) AS r),
        saved AS (INSERT INTO asm_native_pos_sales (device_id,seq,receipt)
          SELECT ${device},seq,r FROM incoming ON CONFLICT DO NOTHING)
        UPDATE asm_native_pos_devices SET catalog=${JSON.stringify(catalog)}::jsonb, revision=${revision}
          WHERE id=${device} AND revision<=${revision}`;
      return res.json({ ok: true, through: Math.max(0, ...sales.map(sale=>sale.Seq)) });
    } catch {
      return bad(res, 503, 'Cloud sync is temporarily unavailable.');
    }
  };
}

export default createNativeCloud();
