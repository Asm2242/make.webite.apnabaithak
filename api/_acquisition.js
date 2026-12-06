import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { getSql } from './_db.js';
import { budgets, intents, plans, services, timelines } from '../js/project-options.js';

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const campaignValue = /^[\p{L}\p{N}._ ()\-]{1,80}$/u;
const analyticsEvents = new Set(['visit', 'portfolio_view', 'pricing_view', 'cta_click']);
const groups = new Set(['home', 'portfolio', 'pricing', 'services', 'about', 'contact']);
const identifier = /^[a-z\d]+(?:-[a-z\d]+)*$/;
const fields = ['source', 'medium', 'campaign', 'content', 'term'];
const statuses = new Set(['New', 'Contacted', 'Qualified', 'Closed']);
let setup;

export class PublicError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function reportFailure(error, res) {
  if (error instanceof PublicError) {
    return res.status(error.status).json({ ok: false, message: error.message });
  }
  console.error('ASM acquisition request failed', error?.code || error?.name);
  return res.status(503).json({ ok: false, message: 'This service is temporarily unavailable. Please try again or contact us directly.' });
}

export function postBody(req, maxBytes = 4096) {
  const origin = req.headers.origin;
  if (req.headers['sec-fetch-site'] === 'cross-site' ||
      (origin && origin !== `https://${req.headers.host}` && origin !== `http://${req.headers.host}`)) {
    throw new PublicError(403, 'Open the form from the ASM Technologies website.');
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw new PublicError(415, 'Application JSON is required.');
  }
  let body = req.body;
  if (typeof body === 'string') {
    if (Buffer.byteLength(body) > maxBytes) throw new PublicError(413, 'The request is too long.');
    try {
      body = JSON.parse(body);
    } catch {
      throw new PublicError(400, 'The request could not be read.');
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new PublicError(400, 'The request could not be read.');
  }
  if (Buffer.byteLength(JSON.stringify(body)) > maxBytes) {
    throw new PublicError(413, 'The request is too long.');
  }
  return body;
}

export function campaign(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(fields.flatMap(key => {
    const value = typeof input[key] === 'string' ? input[key].trim() : '';
    return campaignValue.test(value) ? [[key, value]] : [];
  }));
}

function clean(value, limit) {
  return typeof value === 'string' && value.length <= limit
    ? value.trim().replace(/\r\n?/g, '\n') : '';
}

function option(value, choices) {
  return choices.some(([id]) => value === id) ? value : '';
}

export function validateEnquiry(body) {
  const name = clean(body.name, 100);
  const email = clean(body.email, 150);
  const phone = clean(body.phone, 28);
  const description = clean(body.description, 1200);
  const intent = option(body.intent, intents);
  const service = option(body.service, services);
  const budget = option(body.budget, budgets);
  const timeline = option(body.timeline, timelines);
  if (!validId(body.id) || name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      (body.phone && (!phone || !/^\+?[\d ().-]{7,28}$/.test(phone) || (phone.match(/\d/g) || []).length < 7)) ||
      description.length < 20 || !intent || !service || !budget || !timeline || body.consent !== true) {
    throw new PublicError(400, 'Complete the contact details, project description and consent.');
  }
  const allowAnalytics = body.analytics?.consent === true && uuid.test(body.analytics.session || '');
  const project = clean(body.project, 60);
  return {
    id: body.id, name, email, phone, description, intent, service, budget, timeline,
    business: clean(body.business, 100),
    plan: option(body.plan, plans),
    project: identifier.test(project) ? project : '',
    campaign: allowAnalytics ? campaign(body.analytics.campaign) : {},
    session: allowAnalytics ? body.analytics.session : null,
  };
}

export function validId(value) {
  return typeof value === 'string' && uuid.test(value);
}

export function validateUpdate(body) {
  if (!validId(body.id) || !statuses.has(body.status)) {
    throw new PublicError(400, 'Select a valid enquiry and status.');
  }
  return { id: body.id, status: body.status };
}

export function validateEvent(body) {
  const page = clean(body.page, 115);
  const label = clean(body.label, 60);
  if (!validId(body.id) || !validId(body.session) || body.consent !== true ||
      !analyticsEvents.has(body.event) || !groups.has(body.group) ||
      !/^\/[a-z\d/_\-.]*$/i.test(page) ||
      (body.event === 'cta_click' && !identifier.test(label))) {
    throw new PublicError(400, 'Invalid analytics event.');
  }
  return {
    id: body.id, session: body.session, event: body.event, group: body.group, page,
    label: body.event === 'cta_click' ? label : '', campaign: campaign(body.campaign),
  };
}

function visitor(req, category) {
  const remote = String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  const secret = process.env.ASM_ADMIN_SESSION_KEY || process.env.DATABASE_URL;
  if (!secret) throw new Error('Missing request rate secret');
  return createHmac('sha256', secret).update(`${category}|${new Date().toISOString().slice(0, 13)}|${isIP(remote) ? remote : 'unknown'}`).digest('hex');
}

export async function initAcquisition(sql) {
  await sql`CREATE TABLE IF NOT EXISTS asm_project_enquiries (
    id UUID PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status TEXT NOT NULL DEFAULT 'New',
    intent TEXT NOT NULL,
    service TEXT NOT NULL,
    budget TEXT NOT NULL,
    timeline TEXT NOT NULL,
    plan TEXT NOT NULL,
    project TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL,
    business TEXT NOT NULL,
    description TEXT NOT NULL,
    campaign JSONB NOT NULL DEFAULT '{}'::jsonb,
    contact_consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS asm_anonymous_events (
    id UUID PRIMARY KEY,
    session_id UUID NOT NULL,
    event TEXT NOT NULL,
    page_group TEXT NOT NULL,
    page TEXT NOT NULL,
    label TEXT NOT NULL,
    campaign JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE TABLE IF NOT EXISTS asm_acquisition_rate (
    visitor TEXT NOT NULL,
    window_start TIMESTAMPTZ NOT NULL,
    requests INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (visitor, window_start)
  )`;
}

export async function acquisitionSql() {
  const sql = getSql();
  setup ??= initAcquisition(sql).catch(error => {
    setup = undefined;
    throw error;
  });
  await setup;
  return sql;
}

export async function rateLimit(sql, req, category, maximum) {
  const key = visitor(req, category);
  const rows = await sql`INSERT INTO asm_acquisition_rate AS rate (visitor, window_start)
    VALUES (${key}, date_trunc('hour', NOW()))
    ON CONFLICT (visitor, window_start) DO UPDATE SET requests = rate.requests + 1
    WHERE rate.requests < ${maximum}
    RETURNING requests`;
  if (!rows.length) throw new PublicError(429, 'Too many requests. Please try again later.');
}
