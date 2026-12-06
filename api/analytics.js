import { requireAdmin } from './_admin.js';
import { acquisitionSql, postBody, rateLimit, reportFailure, validateEvent } from './_acquisition.js';

export function analyticsHandler({ db = acquisitionSql, throttle = rateLimit, admin = requireAdmin } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST'].includes(req.method)) {
      res.setHeader('Allow', 'GET, POST');
      return res.status(405).json({ ok: false, message: 'Method not allowed.' });
    }
    if (req.method === 'GET' && !admin(req, res)) return;
    try {
      if (req.method === 'GET') {
        const sql = await db();
        const [summary] = await sql`WITH recent AS (
          SELECT session_id, event FROM asm_anonymous_events
          WHERE created_at >= NOW() - INTERVAL '30 days'
        ), visits AS (SELECT DISTINCT session_id FROM recent WHERE event = 'visit')
        SELECT
          (SELECT COUNT(*) FROM visits)::int AS visits,
          COUNT(*) FILTER (WHERE event = 'portfolio_view')::int AS portfolio_views,
          COUNT(*) FILTER (WHERE event = 'pricing_view')::int AS pricing_views,
          COUNT(*) FILTER (WHERE event = 'cta_click')::int AS cta_clicks,
          COUNT(*) FILTER (WHERE event = 'enquiry_submit')::int AS enquiries,
          (SELECT COUNT(DISTINCT r.session_id) FROM recent r JOIN visits v USING (session_id)
            WHERE r.event = 'enquiry_submit')::int AS converted_visits
        FROM recent`;
        return res.status(200).json({ ok: true, summary });
      }
      const entry = validateEvent(postBody(req, 2500));
      const sql = await db();
      await throttle(sql, req, 'analytics', 180);
      await sql`INSERT INTO asm_anonymous_events (id, session_id, event, page_group, page, label, campaign)
        VALUES (${entry.id}::uuid, ${entry.session}::uuid, ${entry.event}, ${entry.group},
          ${entry.page}, ${entry.label}, ${JSON.stringify(entry.campaign)}::jsonb)
        ON CONFLICT (id) DO NOTHING`;
      return res.status(204).end();
    } catch (error) {
      return reportFailure(error, res);
    }
  };
}

export default analyticsHandler();
