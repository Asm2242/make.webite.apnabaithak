import { requireAdmin } from './_admin.js';
import { acquisitionSql, postBody, PublicError, rateLimit, reportFailure, validateEnquiry, validateUpdate } from './_acquisition.js';

export function enquiryHandler({ db = acquisitionSql, throttle = rateLimit, admin = requireAdmin } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST', 'PATCH'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST, PATCH');
      return res.status(405).json({ ok: false, message: 'Method not allowed.' });
    }
    if (req.method !== 'POST' && !admin(req, res)) return;
    try {
      if (req.method === 'GET') {
        const sql = await db();
        const enquiries = await sql`SELECT id, status, intent, service, budget, timeline, plan,
          project, name, email, phone, business, description, campaign, created_at
          FROM asm_project_enquiries ORDER BY created_at DESC LIMIT 100`;
        return res.status(200).json({ ok: true, enquiries });
      }
      const body = postBody(req);
      if (req.method === 'PATCH') {
        const { id, status } = validateUpdate(body);
        const sql = await db();
        const updated = await sql`UPDATE asm_project_enquiries SET status = ${status}
          WHERE id = ${id}::uuid RETURNING id`;
        if (!updated.length) throw new PublicError(404, 'Enquiry not found.');
        return res.status(200).json({ ok: true });
      }
      if (body.website) throw new PublicError(400, 'Please retry using the visible form.');
      const item = validateEnquiry(body);
      const sql = await db();
      const existing = await sql`SELECT id FROM asm_project_enquiries WHERE id = ${item.id}::uuid`;
      if (existing.length) return res.status(200).json({ ok: true, id: item.id });
      await throttle(sql, req, 'enquiry', 8);
      const source = JSON.stringify(item.campaign);
      await sql`WITH saved AS (
        INSERT INTO asm_project_enquiries (
          id, intent, service, budget, timeline, plan, project, name, email, phone, business, description, campaign
        )
        VALUES (${item.id}::uuid, ${item.intent}, ${item.service}, ${item.budget}, ${item.timeline},
          ${item.plan}, ${item.project}, ${item.name}, ${item.email}, ${item.phone}, ${item.business}, ${item.description}, ${source}::jsonb)
        ON CONFLICT (id) DO NOTHING RETURNING id
      )
      INSERT INTO asm_anonymous_events (id, session_id, event, page_group, page, label, campaign)
      SELECT id, ${item.session}::uuid, 'enquiry_submit', 'contact', '/contact.html', ${item.intent}, ${source}::jsonb
      FROM saved WHERE ${item.session}::uuid IS NOT NULL ON CONFLICT (id) DO NOTHING`;
      return res.status(201).json({ ok: true, id: item.id });
    } catch (error) {
      return reportFailure(error, res);
    }
  };
}

export default enquiryHandler();
