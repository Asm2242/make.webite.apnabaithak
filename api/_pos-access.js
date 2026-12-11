import { createHash } from 'node:crypto';

export const posOrigin = 'https://pos.asmtechnologies.in';
export const digest = value => createHash('sha256').update(value).digest('hex');
export const hex = (value, size) => typeof value === 'string' && value.length === size && /^[a-f0-9]+$/.test(value);
export function posCors(req, res) {
  const cross = req.headers.host === 'www.asmtechnologies.in' && req.headers.origin === posOrigin;
  if (cross) {
    res.setHeader('Access-Control-Allow-Origin', posOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
  return cross;
}

let initialized;
export function ensureAccess(sql) {
  initialized ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_trial_control (
      id INTEGER PRIMARY KEY CHECK (id=1), enabled BOOLEAN NOT NULL DEFAULT TRUE)`;
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_trials (
      id TEXT PRIMARY KEY, label TEXT NOT NULL, approved_email TEXT, code_hash TEXT UNIQUE, trial_days SMALLINT,
      cloud_device TEXT UNIQUE, enabled BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      claim_by TIMESTAMPTZ NOT NULL DEFAULT (NOW()+INTERVAL '30 days'), device_id TEXT UNIQUE, proof_hash TEXT,
      activated_at TIMESTAMPTZ, expires_at TIMESTAMPTZ, last_seen TIMESTAMPTZ)`;
    await sql`ALTER TABLE asm_pos_trials ADD COLUMN IF NOT EXISTS device_limit INTEGER NOT NULL DEFAULT 1`;
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_trial_seats (
      id TEXT PRIMARY KEY, trial_id TEXT NOT NULL REFERENCES asm_pos_trials(id) ON DELETE CASCADE,
      proof_hash TEXT NOT NULL, cloud_device TEXT, platform TEXT NOT NULL, last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
    await sql`CREATE INDEX IF NOT EXISTS asm_pos_trial_seats_parent ON asm_pos_trial_seats(trial_id)`;
    await sql`INSERT INTO asm_pos_trial_control (id) VALUES (1) ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO asm_pos_trial_seats (id,trial_id,proof_hash,cloud_device,platform,last_seen)
      SELECT device_id,id,proof_hash,cloud_device,'windows',COALESCE(last_seen,NOW()) FROM asm_pos_trials
      WHERE device_id IS NOT NULL AND proof_hash IS NOT NULL ON CONFLICT DO NOTHING`;
    await sql`CREATE OR REPLACE FUNCTION asm_pos_join(p_email TEXT,p_code TEXT,p_device TEXT,p_proof TEXT,p_cloud TEXT,p_platform TEXT)
      RETURNS TEXT LANGUAGE plpgsql AS $join$
      DECLARE grant_row asm_pos_trials%ROWTYPE;
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM asm_pos_trial_control WHERE id=1 AND enabled) THEN RETURN 'paused'; END IF;
        IF EXISTS (SELECT 1 FROM asm_pos_trial_seats s JOIN asm_pos_trials g ON g.id=s.trial_id
          WHERE s.id=p_device AND s.proof_hash=p_proof AND g.approved_email=p_email) THEN RETURN 'joined'; END IF;
        IF EXISTS (SELECT 1 FROM asm_pos_trial_seats WHERE id=p_device) THEN RETURN 'claimed'; END IF;

        SELECT * INTO grant_row FROM asm_pos_trials g WHERE g.enabled
          AND (g.expires_at IS NULL OR g.expires_at>NOW())
          AND (g.activated_at IS NOT NULL OR g.claim_by>NOW())
          AND ((p_code IS NOT NULL AND g.code_hash=p_code AND (g.approved_email IS NULL OR g.approved_email=p_email))
            OR (p_code IS NULL AND g.approved_email=p_email AND (g.code_hash IS NULL OR g.activated_at IS NOT NULL)))
          ORDER BY g.activated_at DESC NULLS LAST, g.created_at DESC, g.id LIMIT 1 FOR UPDATE;
        IF NOT FOUND THEN RETURN 'unapproved'; END IF;

        IF EXISTS (SELECT 1 FROM asm_pos_trial_seats WHERE id=p_device AND proof_hash=p_proof AND trial_id=grant_row.id) THEN RETURN 'joined'; END IF;
        IF (SELECT COUNT(*) FROM asm_pos_trial_seats WHERE trial_id=grant_row.id)>=grant_row.device_limit THEN RETURN 'limit'; END IF;

        INSERT INTO asm_pos_trial_seats (id,trial_id,proof_hash,cloud_device,platform)
          VALUES (p_device,grant_row.id,p_proof,p_cloud,p_platform);
        UPDATE asm_pos_trials SET approved_email=p_email, activated_at=COALESCE(activated_at,NOW()),
          expires_at=CASE WHEN activated_at IS NULL AND trial_days IS NOT NULL THEN NOW()+make_interval(days=>trial_days::integer) ELSE expires_at END,
          last_seen=NOW() WHERE id=grant_row.id;
        RETURN 'joined';
      END $join$`;
  })().catch(error => { initialized = undefined; throw error; });
  return initialized;
}

export async function getAccess(sql, device, proof) {
  const [row] = await sql`SELECT g.id AS workspace, g.enabled, c.enabled AS open,
    EXTRACT(EPOCH FROM NOW()) AS now, EXTRACT(EPOCH FROM g.expires_at) AS expiry
    FROM asm_pos_trial_seats s JOIN asm_pos_trials g ON g.id=s.trial_id
    CROSS JOIN asm_pos_trial_control c WHERE c.id=1 AND s.id=${device} AND s.proof_hash=${digest(proof)}`;
  if (!row) return null;
  const now = Number(row.now);
  const expires = row.expiry === null ? null : Number(row.expiry);
  const state = !row.enabled || !row.open ? 'paused' : expires !== null && now >= expires ? 'expired' : 'active';
  const iso = seconds => new Date(seconds * 1000).toISOString();
  return {
    workspace: row.workspace, state, checkedAt: iso(now), expiresAt: expires === null ? null : iso(expires),
    offlineUntil: iso(state === 'active' ? Math.min(now+86400, expires ?? Infinity) : now),
  };
}
