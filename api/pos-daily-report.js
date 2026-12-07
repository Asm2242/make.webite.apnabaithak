import { equalSecrets } from './_customer-auth.js';
import { getSql } from './_db.js';
import { initPos, localDay, summarizeCounters } from './_pos-store.js';

const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const format = paise => amount.format(paise / 100);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false });
  }
  const { CRON_SECRET, POS_REPORT_OWNER_EMAIL, POS_REPORT_RECIPIENT, POS_WHATSAPP_TOKEN, POS_WHATSAPP_PHONE_ID, POS_WHATSAPP_TEMPLATE, POS_WHATSAPP_LANGUAGE = 'en', POS_WHATSAPP_API_VERSION = 'v23.0' } = process.env;
  if (!POS_REPORT_OWNER_EMAIL || !POS_REPORT_RECIPIENT || !POS_WHATSAPP_TOKEN || !POS_WHATSAPP_PHONE_ID || !POS_WHATSAPP_TEMPLATE) return res.status(204).end();
  if (!CRON_SECRET || !equalSecrets(req.headers.authorization, `Bearer ${CRON_SECRET}`)) return res.status(401).json({ ok: false });
  if (!/^\+?[1-9]\d{7,14}$/.test(POS_REPORT_RECIPIENT) || !/^\d+$/.test(POS_WHATSAPP_PHONE_ID) || !/^v\d+\.\d+$/.test(POS_WHATSAPP_API_VERSION)) return res.status(503).json({ ok: false });

  try {
    const sql = getSql();
    await initPos(sql);
    const owners = await sql`SELECT id FROM users WHERE LOWER(email) = ${POS_REPORT_OWNER_EMAIL.trim().toLowerCase()} LIMIT 2`;
    if (owners.length !== 1) return res.status(503).json({ ok: false });
    const owner = owners[0].id;
    const day = localDay(Date.now() - 24 * 60 * 60 * 1000);
    const backups = await sql`SELECT snapshot->'sales' AS sales, snapshot->'movements' AS movements
      FROM asm_pos_backups WHERE owner_id = ${owner}`;
    if (!backups.length) return res.status(204).end();

    const summary = summarizeCounters(backups, day);
    const [claimed] = await sql`INSERT INTO asm_pos_report_dispatch (owner_id, report_day)
      VALUES (${owner}, ${day}::date) ON CONFLICT DO NOTHING RETURNING report_day`;
    if (!claimed) return res.status(204).end();

    const waste = [...summary.wastes].map(([ingredient, qty]) => `${ingredient} ${qty}`).join(', ');
    const methods = Object.entries(summary.payments).map(([method, value]) => `${method} ${format(value)}`).join(' / ');
    const fields = [day, String(summary.bills), format(summary.gross), methods, waste.slice(0, 340) || 'None', String(backups.length)];
    const response = await fetch(`https://graph.facebook.com/${POS_WHATSAPP_API_VERSION}/${POS_WHATSAPP_PHONE_ID}/messages`, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${POS_WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: POS_REPORT_RECIPIENT.replace(/^\+/, ''), type: 'template',
        template: { name: POS_WHATSAPP_TEMPLATE, language: { code: POS_WHATSAPP_LANGUAGE }, components: [
          { type: 'body', parameters: fields.map(text => ({ type: 'text', text })) },
        ] },
      }),
    });
    const status = response.ok ? 'sent' : 'failed';
    await sql`UPDATE asm_pos_report_dispatch SET status = ${status} WHERE owner_id = ${owner} AND report_day = ${day}::date`;
    if (!response.ok) console.error('ASM Counter WhatsApp delivery failed:', response.status);
    return res.status(response.ok ? 200 : 502).json({ ok: response.ok });
  } catch (error) {
    console.error('ASM Counter daily report:', error?.code || error?.name);
    return res.status(503).json({ ok: false });
  }
}
