import { activeCustomerId, customerToken } from './_customer-auth.js';
import { getSql } from './_db.js';
import { counterSummary, initPos, isPosSnapshot } from './_pos-store.js';

const POS_ORIGIN = 'https://pos.asmtechnologies.in';
const ACCOUNT_HOST = 'www.asmtechnologies.in';

function fail(res, code, msg) { return res.status(code).json({ ok: false, msg }); }

export function makePosSyncHandler({ sqlClient = getSql, ownerFor = activeCustomerId } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    const { origin, host } = req.headers;
    const fromPos = host === ACCOUNT_HOST && origin === POS_ORIGIN;
    if (fromPos) {
      res.setHeader('Access-Control-Allow-Origin', POS_ORIGIN);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS' && fromPos) {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      return res.status(204).end();
    }
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      return fail(res, 405, 'Method not allowed.');
    }
    const allowedOrigin = fromPos || origin === `https://${host}`;
    if ((origin && !allowedOrigin) || (req.method === 'POST' && (!allowedOrigin || req.headers['sec-fetch-site'] === 'cross-site'))) {
      return fail(res, 403, 'Use cloud backup from the POS app.');
    }
    if (!customerToken(req)) return fail(res, 401, 'Sign in on ASM Technologies to use cloud backup.');
    try {
      const sql = sqlClient();
      const owner = await ownerFor(sql, req);
      if (!owner) return fail(res, 401, 'Sign in on ASM Technologies to use cloud backup.');
      if (req.method === 'GET' && req.query?.action === 'desktop-session') return res.status(200).json({ ok: true, owner });
      await initPos(sql);
      if (req.method === 'GET') return res.status(200).json({ ok: true, owner, ...await counterSummary(sql, owner) });
      if (req.body?.owner !== owner) return fail(res, 403, 'Sign in with the ASM account connected to this counter.');
      const snapshot = req.body.snapshot;
      const json = JSON.stringify(snapshot);
      if (!json) return fail(res, 400, 'Backup is missing.');
      if (Buffer.byteLength(json) > 950000) return fail(res, 413, 'This counter has reached its demo backup limit. Export your sales to keep a copy.');
      if (!isPosSnapshot(snapshot)) return fail(res, 400, 'Backup format is invalid.');
      if (req.body.append === true && ['restaurant', 'cafe', 'retail'].includes(snapshot.businessType)) {
        await sql`INSERT INTO asm_pos_backups (owner_id, device_id, revision, snapshot)
        VALUES (${owner}, ${snapshot.deviceId}::uuid, ${snapshot.revision}, ${json}::jsonb)
        ON CONFLICT (owner_id, device_id) DO UPDATE SET
          revision = GREATEST(asm_pos_backups.revision, EXCLUDED.revision), updated_at = NOW(),
          snapshot = (CASE WHEN asm_pos_backups.revision <= EXCLUDED.revision THEN EXCLUDED.snapshot ELSE asm_pos_backups.snapshot END)
            || (SELECT jsonb_object_agg(kind, entries) FROM (
              SELECT kind, COALESCE(jsonb_agg(entry ORDER BY (entry->>'time')::bigint) FILTER (WHERE entry IS NOT NULL), '[]'::jsonb) AS entries
              FROM (VALUES ('sales'), ('movements')) AS ledger(kind)
              LEFT JOIN LATERAL (
                SELECT DISTINCT ON (entry->>'id') entry
                FROM jsonb_array_elements((asm_pos_backups.snapshot->kind) || (EXCLUDED.snapshot->kind)) WITH ORDINALITY AS records(entry, position)
                ORDER BY entry->>'id', position
              ) AS unique_record ON TRUE
              GROUP BY kind
            ) AS merged)`;
      } else {
        await sql`INSERT INTO asm_pos_backups (owner_id, device_id, revision, snapshot)
        VALUES (${owner}, ${snapshot.deviceId}::uuid, ${snapshot.revision}, ${json}::jsonb)
        ON CONFLICT (owner_id, device_id) DO UPDATE SET revision = EXCLUDED.revision,
          snapshot = EXCLUDED.snapshot, updated_at = NOW()
        WHERE asm_pos_backups.revision < EXCLUDED.revision`;
      }
      return res.status(200).json({ ok: true, ...await counterSummary(sql, owner) });
    } catch (error) {
      console.error('ASM Counter backup:', error?.code || error?.name);
      return fail(res, 503, 'Backup is temporarily unavailable.');
    }
  };
}

export default makePosSyncHandler();
