import { createHmac, randomInt } from 'node:crypto';
import { isIP } from 'node:net';
import { getSql } from './_db.js';
import { digest, ensureAccess, getAccess, hex, posCors, posOrigin } from './_pos-access.js';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const fail = (res, status, message) => res.status(status).json({ok:false,message});
const codeHash = (key, value) => createHmac('sha256',key).update('asm-pos-link/v1:' + value).digest('hex');

let schema;
function initialize(sql) {
  schema ??= (async () => {
    await ensureAccess(sql);
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_device_codes (
      hash TEXT PRIMARY KEY, trial_id TEXT NOT NULL REFERENCES asm_pos_trials(id) ON DELETE CASCADE,
      issuer TEXT NOT NULL REFERENCES asm_pos_trial_seats(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL, claimed_device TEXT)`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS asm_pos_device_code_active ON asm_pos_device_codes(issuer) WHERE claimed_device IS NULL`;
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_device_code_attempts (
      bucket BIGINT NOT NULL, id TEXT NOT NULL, attempts INTEGER NOT NULL, PRIMARY KEY(bucket,id))`;
    await sql`CREATE OR REPLACE FUNCTION asm_pos_redeem_link(p_hash TEXT,p_device TEXT,p_proof TEXT,p_platform TEXT)
      RETURNS TEXT LANGUAGE plpgsql AS $redeem$
      DECLARE grant_row asm_pos_trials%ROWTYPE;
      DECLARE invite asm_pos_device_codes%ROWTYPE;
      BEGIN
        SELECT g.* INTO grant_row FROM asm_pos_trials g JOIN asm_pos_device_codes c ON c.trial_id=g.id
          WHERE c.hash=p_hash AND c.expires_at>clock_timestamp()
          AND g.enabled AND (g.expires_at IS NULL OR g.expires_at>clock_timestamp())
          AND EXISTS (SELECT 1 FROM asm_pos_trial_control WHERE id=1 AND enabled)
          FOR UPDATE OF g;
        IF NOT FOUND THEN RETURN 'unavailable'; END IF;

        SELECT * INTO invite FROM asm_pos_device_codes WHERE hash=p_hash AND expires_at>clock_timestamp() FOR UPDATE;
        IF NOT FOUND THEN RETURN 'unavailable'; END IF;
        IF invite.claimed_device IS NOT NULL THEN
          IF invite.claimed_device=p_device AND EXISTS (SELECT 1 FROM asm_pos_trial_seats
            WHERE id=p_device AND proof_hash=p_proof AND trial_id=grant_row.id) THEN RETURN 'joined'; END IF;
          RETURN 'unavailable';
        END IF;
        IF EXISTS (SELECT 1 FROM asm_pos_trial_seats WHERE id=p_device) THEN RETURN 'occupied'; END IF;
        IF (SELECT COUNT(*) FROM asm_pos_trial_seats WHERE trial_id=grant_row.id)>=grant_row.device_limit THEN RETURN 'limit'; END IF;
        INSERT INTO asm_pos_trial_seats (id,trial_id,proof_hash,platform) VALUES (p_device,grant_row.id,p_proof,p_platform);
        UPDATE asm_pos_device_codes SET claimed_device=p_device WHERE hash=p_hash;
        RETURN 'joined';
      END $redeem$`;
  })().catch(error=>{schema=undefined;throw error;});
  return schema;
}

async function allowAttempt(sql,key,req,device,action) {
  const forwarded = req.headers['x-vercel-forwarded-for'];
  const address = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '';
  const keys = [
    [action+':device:'+device, action==='redeem'?8:20],
    [action+':global', 900],
  ];
  if (isIP(address)) keys.push([action+':ip:'+codeHash(key,address),35]);
  const window = Math.floor(Date.now()/300000);
  const counters = await sql`INSERT INTO asm_pos_device_code_attempts(bucket,id,attempts)
    SELECT ${window}, id, 1 FROM jsonb_array_elements_text(${JSON.stringify(keys.map(([id])=>id))}::jsonb) AS bucket_keys(id) ORDER BY id
    ON CONFLICT (bucket,id) DO UPDATE SET attempts=asm_pos_device_code_attempts.attempts+1 RETURNING id,attempts`;
  return counters.every(row=>row.attempts<=keys.find(([id])=>id===row.id)[1]);
}

export function createDeviceLinkHandler({sqlFactory=getSql, secret=()=>process.env.ASM_ADMIN_SESSION_KEY}={}) {
  return async function handler(req,res) {
    res.setHeader('Cache-Control','no-store');
    const cross = posCors(req,res);
    if (req.method === 'OPTIONS' && cross) return res.status(204).end();
    if (req.method !== 'POST') return fail(res,405,'Use POST.');
    if (req.headers.origin && req.headers.origin !== posOrigin && !cross) return fail(res,403,'Open the official POS counter.');
    const {action,device,proof,platform,code} = req.body ?? {};
    if (!['list','issue','redeem'].includes(action) || !hex(device,32) || !hex(proof,64)) return fail(res,400,'Invalid device request.');
    const formatted = typeof code === 'string' && code.length<=10 ? code.trim().toUpperCase().replace('-','') : '';
    if (action==='redeem' && (!/^[A-Z0-9]{6}$/.test(formatted) || !['windows','web'].includes(platform))) {
      return fail(res,400,'Enter the six-character code shown on your other device.');
    }
    const key=secret();
    if (!key) return fail(res,503,'Device linking is unavailable.');
    try {
      const sql=sqlFactory();
      await initialize(sql);
      if (action==='redeem') {
        if (!await allowAttempt(sql,key,req,device,action)) return fail(res,429,'Too many attempts. Wait five minutes and try again.');
        const [result]=await sql`SELECT asm_pos_redeem_link(${codeHash(key,formatted)},${device},${digest(proof)},${platform}) AS state`;
        if (result.state==='limit') return fail(res,409,'All device slots for this workspace are occupied.');
        if (result.state==='occupied') return fail(res,409,'This device is already activated. Use its saved counter.');
        if (result.state!=='joined') return fail(res,403,'This link code is invalid, expired or already used. Generate a new code.');
        const seat=await getAccess(sql,device,proof);
        if (!seat || seat.state!=='active') return fail(res,403,'This workspace is paused or expired.');
        return res.status(200).json({ok:true,...seat});
      }

      const seat=await getAccess(sql,device,proof);
      if (!seat) return fail(res,401,'Activate this device before linking counters.');
      if (seat.state!=='active') return fail(res,403,'This workspace is paused or expired.');
      if (action==='list') {
        const [grant]=await sql`SELECT device_limit FROM asm_pos_trials WHERE id=${seat.workspace}`;
        const rows=await sql`SELECT platform,last_seen,(id=${device}) AS current FROM asm_pos_trial_seats
          WHERE trial_id=${seat.workspace} ORDER BY (id=${device}) DESC,last_seen DESC`;
        return res.status(200).json({ok:true,limit:grant.device_limit,devices:rows});
      }

      if (!await allowAttempt(sql,key,req,device,action)) return fail(res,429,'Too many codes generated. Wait five minutes.');
      // Keep expiry and rate-limit tables small.
      await sql`DELETE FROM asm_pos_device_code_attempts WHERE bucket < ${Math.floor(Date.now()/300000)-2}`;
      await sql`DELETE FROM asm_pos_device_codes WHERE expires_at<=NOW()`;
      for (let attempt=0;attempt<3;attempt+=1) {
        const raw=Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('');
        const [issued]=await sql`INSERT INTO asm_pos_device_codes (hash,trial_id,issuer,expires_at)
          SELECT ${codeHash(key,raw)},id,${device},NOW()+INTERVAL '5 minutes' FROM asm_pos_trials g
          WHERE id=${seat.workspace} AND enabled AND (expires_at IS NULL OR expires_at>NOW())
          AND (SELECT COUNT(*) FROM asm_pos_trial_seats WHERE trial_id=g.id) < g.device_limit
          AND EXISTS (SELECT 1 FROM asm_pos_trial_control WHERE id=1 AND enabled)
          ON CONFLICT (issuer) WHERE claimed_device IS NULL DO UPDATE SET hash=EXCLUDED.hash,expires_at=EXCLUDED.expires_at RETURNING expires_at`;
        if (issued) return res.status(200).json({ok:true,code:raw.slice(0,3)+'-'+raw.slice(3),expiresAt:issued.expires_at,validFor:300});
      }
      return fail(res,409,'No free device slot is available, or the workspace is paused.');
    } catch (error) {
      if (error.code==='23505') return fail(res,409,'This device is already activated.');
      console.error('POS device link:',error.code || error.name);
      return fail(res,503,'Device linking is temporarily unavailable.');
    }
  };
}

export default createDeviceLinkHandler();
