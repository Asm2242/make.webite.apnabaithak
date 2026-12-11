import { getSql } from './_db.js';
import { digest, ensureAccess, getAccess, hex, posCors } from './_pos-access.js';

let ready;
function initialize(sql) {
  ready ??= (async () => {
    await ensureAccess(sql);
    await sql`CREATE TABLE IF NOT EXISTS asm_pos_workspace_events (
      workspace TEXT NOT NULL REFERENCES asm_pos_trials(id) ON DELETE CASCADE,
      seq BIGINT GENERATED ALWAYS AS IDENTITY,
      id TEXT NOT NULL,
      device TEXT NOT NULL REFERENCES asm_pos_trial_seats(id),
      body JSONB NOT NULL,
      PRIMARY KEY(workspace,id),
      UNIQUE(workspace,seq))`;
    await sql`CREATE OR REPLACE FUNCTION asm_pos_exchange(p_workspace TEXT,p_device TEXT,p_cursor BIGINT,p_events JSONB)
      RETURNS TABLE(cursor BIGINT, operation JSONB, origin TEXT) LANGUAGE plpgsql AS $exchange$
      BEGIN
        PERFORM 1 FROM asm_pos_trials g WHERE g.id=p_workspace AND g.enabled AND
          (g.expires_at IS NULL OR g.expires_at>NOW()) FOR UPDATE;
        IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM asm_pos_trial_control WHERE id=1 AND enabled) THEN
          RAISE EXCEPTION 'Inactive workspace' USING ERRCODE='42501';
        END IF;
        INSERT INTO asm_pos_workspace_events (workspace,id,device,body)
          SELECT p_workspace,entry->>'id',p_device,entry FROM jsonb_array_elements(p_events) WITH ORDINALITY AS batch(entry,position)
          ORDER BY position ON CONFLICT (workspace,id) DO NOTHING;
        RETURN QUERY SELECT e.seq,e.body,e.device FROM asm_pos_workspace_events e
          WHERE e.workspace=p_workspace AND e.seq>p_cursor ORDER BY e.seq LIMIT 21;
      END $exchange$`;
  })().catch(error=>{ready=undefined;throw error;});
  return ready;
}

const int = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const modes = ['restaurant','cafe','retail'];
function valid(event) {
  if (!str(event?.id, 100) || !/^[\w-]+$/.test(event.id)) return false;
  const p = event.value;
  if (!p || typeof p !== 'object' || Buffer.byteLength(JSON.stringify(event))>55000) return false;
  switch (event.kind) {
    case 'business':
      return str(p.name,100) && modes.includes(p.category);
    case 'item':
      return str(p.id,80) && str(p.sku,70) && str(p.name,100) && typeof p.group === 'string' && p.group.length <= 80 &&
        int(p.price,0,1e9) && int(p.gst,0,10000) && int(p.delta,-1e6,1e6) && ['restaurant','retail'].includes(p.mode);
    case 'sale':
      return p.id === event.id && str(p.number,80) && int(p.time,1,8640000000000000) && int(p.total,0,1e14) &&
        int(p.subtotal,0,1e14) && int(p.tax,0,1e14) && ['restaurant','retail'].includes(p.mode) &&
        ['takeaway','dine-in'].includes(p.fulfillment) && Array.isArray(p.payments) && p.payments.length>0 && p.payments.length<=3 &&
        p.payments.every(pay=>['Cash','UPI','Card'].includes(pay?.method) && int(pay.amount,0,1e14)) &&
        Array.isArray(p.lines) && p.lines.length>0 && p.lines.length<=200 &&
        p.lines.every(line=>str(line?.id,80) && str(line.name,100) && int(line.qty,1,10000) && int(line.price,0,1e9));
    default: return false;
  }
}

export function createWorkspaceHandler({sqlFactory=getSql}={}) {
  return async function handler(req,res) {
    const cors=posCors(req,res);
    if (req.method==='OPTIONS' && cors) return res.status(204).end();
    res.setHeader('Cache-Control','no-store');
    if (req.method!=='POST') return res.status(405).json({ok:false,message:'Use POST.'});
    const {device,proof,cursor,events}=req.body ?? {};
    if (!hex(device,32) || !hex(proof,64) || !int(cursor,0,Number.MAX_SAFE_INTEGER) || !Array.isArray(events) ||
        events.length>40 || Buffer.byteLength(JSON.stringify(events))>800000 || !events.every(valid)) {
      return res.status(400).json({ok:false,message:'The workspace update is invalid.'});
    }
    try {
      const sql=sqlFactory();
      await initialize(sql);
      const access=await getAccess(sql,device,proof);
      if (!access) return res.status(401).json({ok:false,message:'Activate this device again.'});
      // Paused counters can still retrieve previously saved data using their valid seat.
      const rows=access.state==='active'
        ? await sql`SELECT * FROM asm_pos_exchange(${access.workspace},${device},${cursor}::bigint,${JSON.stringify(events)}::jsonb)`
        : await sql`SELECT seq AS cursor,body AS operation,device AS origin FROM asm_pos_workspace_events
          WHERE workspace=${access.workspace} AND seq>${cursor} ORDER BY seq LIMIT 21`;
      const page=rows.slice(0,20);
      await sql`UPDATE asm_pos_trial_seats SET last_seen=NOW() WHERE id=${device} AND proof_hash=${digest(proof)}`;
      return res.status(200).json({ok:true,access,accepted:access.state==='active'?events.map(event=>event.id):[],
        cursor:page.length?Number(page.at(-1).cursor):cursor,more:rows.length>20,
        events:page.map(row=>({ ...row.operation, origin:row.origin,position:Number(row.cursor) }))});
    } catch (error) {
      const status=error.code==='42501'?403:503;
      console.error('POS workspace:',error.code || error.name);
      return res.status(status).json({ok:false,message:status===403?'Workspace paused.':'Workspace sync is temporarily unavailable.'});
    }
  };
}
export default createWorkspaceHandler();
