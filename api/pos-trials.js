import { createHash, randomBytes } from 'node:crypto';
import { requireAdmin } from './_admin.js';
import { getSql } from './_db.js';
import { ensureNativeCloud } from './pos-native-cloud.js';

const host = 'pos.asmtechnologies.in';
const hash = value => createHash('sha256').update(value).digest('hex');
const hex = (value, length) => typeof value === 'string' && value.length === length && /^[a-f0-9]+$/.test(value);
const rejected = (res, status, message) => res.status(status).json({ ok: false, message });
const clock = seconds => new Date(Number(seconds) * 1000).toISOString();

let migration;
function ensureSchema(sql) {
  migration ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_trial_control (
      id INTEGER PRIMARY KEY CHECK (id=1), enabled BOOLEAN NOT NULL DEFAULT TRUE)`;
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_trials (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, approved_email TEXT, code_hash TEXT UNIQUE, trial_days SMALLINT,
      cloud_device TEXT UNIQUE,
      enabled BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      claim_by TIMESTAMPTZ NOT NULL DEFAULT (NOW()+INTERVAL '30 days'),
      device_id TEXT UNIQUE, proof_hash TEXT, activated_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ, last_seen TIMESTAMPTZ)`;
    await sql`INSERT INTO asm_pos_trial_control (id) VALUES (1) ON CONFLICT DO NOTHING`;
  })().catch(error => { migration = undefined; throw error; });
  return migration;
}

function seatState(row) {
  if (!row) return null;
  const now = Number(row.now);
  const expires = row.expiry === null ? null : Number(row.expiry);
  const status = !row.enabled || !row.open ? 'paused' : expires !== null && now >= expires ? 'expired' : 'active';
  const deadline = status === 'active' ? Math.min(now + 86400, expires ?? Infinity) : now;
  return {
    state: status,
    checkedAt: clock(now),
    expiresAt: expires === null ? null : clock(expires),
    offlineUntil: clock(deadline),
  };
}

export function createTrialHandler({ sqlFactory = getSql, admin = requireAdmin } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const action = req.method === 'GET' ? req.query?.action : req.body?.action;
    const body = req.body ?? {};
    const probe = req.method === 'GET' && action === 'probe';
    const desktop = req.method === 'POST' && ['activate', 'check'].includes(action);
    if (!probe && !desktop) {
      if (!['GET','POST'].includes(req.method)) return rejected(res, 405, 'Use GET or POST.');
      if (req.headers.host !== host || (req.method === 'POST' && req.headers.origin !== 'https://' + host)) {
        return rejected(res, 403, 'Open the POS admin on its official domain.');
      }
      if (!admin(req,res)) return;
    }
    const code = action === 'activate' && typeof body.code === 'string' ? body.code.toLowerCase().replace(/[\s-]/g, '') : '';
    if (desktop && (!hex(body.device, 32) || !hex(body.proof, 64) ||
        (action === 'activate' && ((code && !hex(code, 30)) || !hex(body.cloudDevice, 32) || !hex(body.cloudProof, 64))))) {
      return rejected(res, 400, 'Check the activation code and try again.');
    }
    try {
      const sql = sqlFactory();
      await ensureSchema(sql);
      if (probe) return res.status(200).json({ ok:true, service:'asm-pos-activation' });
      if (desktop) {
        await ensureNativeCloud(sql);
        const proof = hash(body.proof);
        if (action === 'activate') {
          const [customer] = await sql`SELECT verified_google_email FROM asm_native_pos_devices
            WHERE id=${body.cloudDevice} AND token_hash=${hash(body.cloudProof)}
              AND owner_id IS NOT NULL AND verified_google_email IS NOT NULL`;
          if (!customer) return rejected(res,403,'Sign in with Google on ASM Technologies and approve this PC first.');
          const [claimed] = await sql`WITH eligible AS (
            SELECT t.id FROM asm_pos_trials t JOIN asm_pos_trial_control c ON c.id=1
            WHERE c.enabled AND t.enabled
              AND ((${code} <> '' AND t.code_hash=${hash(code)}
                        AND (t.approved_email IS NULL OR t.approved_email=${customer.verified_google_email}))
                   OR (${code} = '' AND t.code_hash IS NULL AND t.approved_email=${customer.verified_google_email}))
              AND ((t.device_id IS NULL AND t.claim_by>NOW())
                   OR (t.device_id=${body.device} AND t.proof_hash=${proof} AND t.cloud_device=${body.cloudDevice}))
              AND NOT EXISTS (SELECT 1 FROM asm_pos_trials existing WHERE existing.device_id=${body.device} AND existing.id<>t.id)
            ORDER BY (t.device_id IS NOT NULL) DESC,t.created_at ASC,t.id
            LIMIT 1 FOR UPDATE OF t
          ) UPDATE asm_pos_trials t SET device_id=${body.device}, proof_hash=${proof},
            cloud_device=${body.cloudDevice}, approved_email=${customer.verified_google_email},
            activated_at=COALESCE(t.activated_at,NOW()),
            expires_at=CASE WHEN t.activated_at IS NOT NULL OR t.trial_days IS NULL THEN t.expires_at
              ELSE NOW()+make_interval(days => t.trial_days::integer) END, last_seen=NOW()
          FROM eligible WHERE t.id=eligible.id RETURNING t.id`;
          if (!claimed) {
            const [control] = await sql`SELECT enabled FROM asm_pos_trial_control WHERE id=1`;
            return rejected(res, 403, control.enabled ? (code ? 'This code is unavailable or already used. Contact ASM Technologies.' : 'This Google email has no approved access. Enter a code or contact ASM Technologies.') : 'Desktop activation is paused. Contact ASM Technologies.');
          }
        }
        const [row] = await sql`UPDATE asm_pos_trials AS t SET last_seen=NOW()
          FROM asm_pos_trial_control AS c WHERE c.id=1 AND t.device_id=${body.device} AND t.proof_hash=${proof}
          RETURNING t.enabled, c.enabled AS open, EXTRACT(EPOCH FROM NOW()) AS now,
                    EXTRACT(EPOCH FROM t.expires_at) AS expiry`;
        if (!row) return rejected(res, 401, 'This PC is no longer activated. Contact ASM Technologies.');
        return res.status(200).json({ ok:true, ...seatState(row) });
      }
      if (req.method === 'GET') {
        const [control] = await sql`SELECT enabled FROM asm_pos_trial_control WHERE id=1`;
        const licenses = await sql`SELECT id,label,approved_email,(code_hash IS NOT NULL) AS has_code,trial_days,enabled,created_at,claim_by,activated_at,expires_at,last_seen
          FROM asm_pos_trials ORDER BY created_at DESC,id LIMIT 300`;
        return res.status(200).json({ok:true, enabled:control.enabled, licenses});
      }
      if (action === 'create') {
        const label = typeof body.label === 'string' ? body.label.trim() : '';
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const byEmail = body.method === 'email';
        if (!label || label.length>100 || !['email','code'].includes(body.method) || !['trial','permanent'].includes(body.kind) ||
            (byEmail && (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) {
          return rejected(res,400,'Enter a customer name, access type and a valid Google email for email approval.');
        }
        const raw = byEmail ? null : randomBytes(15).toString('hex');
        await sql`INSERT INTO asm_pos_trials (id,label,approved_email,code_hash,trial_days)
          VALUES (${randomBytes(16).toString('hex')},${label},${byEmail?email:null},${raw?hash(raw):null},${body.kind==='trial'?30:null})`;
        return res.status(201).json({ok:true,code:raw?.match(/.{5}/g).join('-').toUpperCase() ?? null});
      }
      if (action === 'control' && typeof body.enabled === 'boolean') {
        await sql`UPDATE asm_pos_trial_control SET enabled=${body.enabled} WHERE id=1`;
        return res.status(200).json({ok:true});
      }
      if (action === 'license' && typeof body.enabled === 'boolean' && hex(body.id,32)) {
        const [updated] = await sql`UPDATE asm_pos_trials SET enabled=${body.enabled} WHERE id=${body.id} RETURNING id`;
        return updated ? res.status(200).json({ok:true}) : rejected(res,404,'The license was not found.');
      }
      return rejected(res,400,'Choose an available action.');
    } catch (error) {
      if (error.code === '23505' && desktop) return rejected(res,409,'This PC already has an activation.');
      return rejected(res,503,'The POS activation service is temporarily unavailable.');
    }
  };
}

export default createTrialHandler();
