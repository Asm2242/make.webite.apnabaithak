import { randomBytes } from 'node:crypto';
import { requireAdmin } from './_admin.js';
import { getSql } from './_db.js';
import { ensureNativeCloud } from './pos-native-cloud.js';

import { activeGoogleCustomer } from './_customer-auth.js';
import { digest as hash, ensureAccess, getAccess, hex, posCors } from './_pos-access.js';

const host = 'pos.asmtechnologies.in';
const rejected = (res, status, message) => res.status(status).json({ ok: false, message });

export function createTrialHandler({ sqlFactory = getSql, admin = requireAdmin, google = activeGoogleCustomer } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const fromPOS = posCors(req,res);
    if (req.method === 'OPTIONS' && fromPOS) return res.status(204).end();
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
    const web = body.platform === 'web';
    const byPair = hex(body.cloudDevice,32) && hex(body.cloudProof,64);
    if (web && desktop && !byPair && action === 'activate' && !fromPOS && req.headers.origin !== 'https://' + host) {
      return rejected(res,403,'Open the business counter on pos.asmtechnologies.in.');
    }
    if (desktop && (!hex(body.device, 32) || !hex(body.proof, 64) ||
        (action === 'activate' && ((code && !hex(code, 30)) || (!web && (!hex(body.cloudDevice, 32) || !hex(body.cloudProof, 64))))))) {
      return rejected(res, 400, 'Check the activation code and try again.');
    }
    try {
      const sql = sqlFactory();
      await ensureAccess(sql);
      if (probe) return res.status(200).json({ ok:true, service:'asm-pos-activation' });
      if (desktop) {
        if (action === 'activate') {
          let customer;
          if (web && !byPair) customer = await google(sql,req);
          else {
            await ensureNativeCloud(sql);
            [customer] = await sql`SELECT verified_google_email FROM asm_native_pos_devices
              WHERE id=${body.cloudDevice} AND token_hash=${hash(body.cloudProof)} AND owner_id IS NOT NULL
              AND verified_google_email IS NOT NULL`;
          }
          if (!customer) return rejected(res,401,'Sign in with Google on ASM Technologies first.');
          const [join] = await sql`SELECT asm_pos_join(${customer.verified_google_email},${code ? hash(code) : null},
            ${body.device},${hash(body.proof)},${web ? null : body.cloudDevice},${web ? 'web' : 'windows'}) AS state`;
          if (join.state !== 'joined') return rejected(res,403,({
            limit:'All device slots for this trial are occupied.',
            paused:'Desktop activation is paused. Contact ASM Technologies.',
            claimed:'This device already has an activation.',
            unapproved:'This Google email has no available access. Check your invitation or contact ASM Technologies.',
          })[join.state] || 'Could not activate this counter.');
        }
        const seat = await getAccess(sql,body.device,body.proof);
        if (!seat) return rejected(res,401,'This device is no longer activated. Contact ASM Technologies.');
        await sql`UPDATE asm_pos_trial_seats SET last_seen=NOW() WHERE id=${body.device}`;
        return res.status(200).json({ok:true,...seat});
      }
      if (req.method === 'GET') {
        const [control] = await sql`SELECT enabled FROM asm_pos_trial_control WHERE id=1`;
        const licenses = await sql`SELECT id,label,approved_email,(code_hash IS NOT NULL) AS has_code,trial_days,enabled,created_at,claim_by,activated_at,expires_at,device_limit,
          GREATEST(last_seen,(SELECT MAX(last_seen) FROM asm_pos_trial_seats s WHERE s.trial_id=asm_pos_trials.id)) AS last_seen,
          (SELECT COUNT(*)::integer FROM asm_pos_trial_seats s WHERE s.trial_id=asm_pos_trials.id) AS devices
          FROM asm_pos_trials ORDER BY created_at DESC,id LIMIT 300`;
        return res.status(200).json({ok:true, enabled:control.enabled, licenses});
      }
      if (action === 'create') {
        const deviceLimit = Number(body.deviceLimit ?? 1);
        if (![1, 2, 3].includes(deviceLimit)) return rejected(res,400,'Choose one to three devices.');
        const label = typeof body.label === 'string' ? body.label.trim() : '';
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const byEmail = body.method === 'email';
        if (!label || label.length>100 || !['email','code'].includes(body.method) || !['trial','permanent'].includes(body.kind) ||
            (byEmail && (email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) {
          return rejected(res,400,'Enter a customer name, access type and a valid Google email for email approval.');
        }
        const raw = byEmail ? null : randomBytes(15).toString('hex');
        await sql`INSERT INTO asm_pos_trials (id,label,approved_email,code_hash,trial_days,device_limit)
          VALUES (${randomBytes(16).toString('hex')},${label},${byEmail?email:null},${raw?hash(raw):null},${body.kind==='trial'?30:null},${deviceLimit})`;
        return res.status(201).json({ok:true,code:raw?.match(/.{5}/g).join('-').toUpperCase() ?? null});
      }
      if (action === 'device-limit' && [1,2,3].includes(body.limit) && hex(body.id,32)) {
        const [updated] = await sql`UPDATE asm_pos_trials SET device_limit=${body.limit} WHERE id=${body.id}
          AND (SELECT COUNT(*) FROM asm_pos_trial_seats WHERE trial_id=${body.id})<=${body.limit} RETURNING id`;
        return updated ? res.status(200).json({ok:true}) : rejected(res,409,'Choose a limit that includes the activated devices.');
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
