import { budgets, intents, services, timelines } from './project-options.js';

const inbox = document.querySelector('#inboxItems');
const inboxStatus = document.querySelector('#inboxStatus');
const stats = document.querySelector('#acquisitionStats');
const statsStatus = document.querySelector('#acquisitionStatsStatus');
const refresh = document.querySelector('#refreshInbox');
const statuses = ['New', 'Contacted', 'Qualified', 'Closed'];
const dates = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const label = (options, id) => options.find(option => option[0] === id)?.[1] || id;

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = content;
  return element;
}

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(body.message || body.msg || 'The request was not completed.');
  return body;
}

function card(item) {
  const box = node('details', '', 'rounded-lg border border-slate-700 p-3 min-w-0');
  const title = node('summary', '', 'cursor-pointer font-medium break-words');
  title.textContent = [label(intents, item.intent), item.business || item.name, item.status].join(' · ');
  box.append(title);

  const fields = node('dl', '', 'grid grid-cols-[minmax(85px,0.35fr)_minmax(0,1fr)] gap-x-2 gap-y-1 my-3 text-sm');
  const timestamp = new Date(item.created_at);
  for (const [key, value] of Object.entries({
    Name: item.name, Email: item.email, Phone: item.phone,
    Service: label(services, item.service), Budget: label(budgets, item.budget), Timeline: label(timelines, item.timeline),
    Package: item.plan, 'Reference project': item.project,
    Received: Number.isFinite(timestamp.getTime()) && dates.format(timestamp),
    Campaign: Object.entries(item.campaign || {}).map(([field, tag]) => field + ' ' + tag).join(' · '),
  })) {
    if (value) fields.append(node('dt', key, 'text-slate-300'), node('dd', value, 'break-words'));
  }
  const description = node('p', item.description, 'whitespace-pre-wrap break-words text-sm mb-3');
  const updateLabel = node('label', 'Update status ', 'flex flex-wrap gap-2 items-center text-sm');
  const select = node('select', '', 'rounded bg-slate-800 border border-slate-600 px-2 py-2');
  for (const status of statuses) select.append(new Option(status, status, false, item.status === status));
  updateLabel.append(select);
  select.addEventListener('change', async () => {
    select.disabled = true;
    try {
      await request('/api/enquiries', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, status: select.value }),
      });
      item.status = select.value;
      title.textContent = [label(intents, item.intent), item.business || item.name, item.status].join(' · ');
      inboxStatus.textContent = 'Enquiry status updated.';
    } catch (error) {
      select.value = item.status;
      inboxStatus.textContent = error.message;
    } finally {
      select.disabled = false;
    }
  });
  box.append(fields, description, updateLabel);
  return box;
}

async function loadInbox() {
  refresh.disabled = true;
  inboxStatus.textContent = 'Loading enquiries…';
  try {
    const { enquiries } = await request('/api/enquiries');
    inbox.replaceChildren(...enquiries.map(card));
    inboxStatus.textContent = enquiries.length ? `${enquiries.length} recent enquiries` : 'No enquiries received yet.';
  } catch (error) {
    inboxStatus.textContent = error.message;
  } finally {
    refresh.disabled = false;
  }
}

async function loadAnalytics() {
  statsStatus.textContent = 'Loading analytics…';
  try {
    const { summary } = await request('/api/analytics');
    const metric = value => Number(value) || 0;
    const visits = metric(summary.visits);
    const conversion = visits ? (100 * metric(summary.converted_visits) / visits).toFixed(1) + '%' : '—';
    stats.replaceChildren(...Object.entries({
      'Measured sessions': visits, 'Portfolio views': metric(summary.portfolio_views),
      'Pricing views': metric(summary.pricing_views), 'CTA clicks': metric(summary.cta_clicks),
      'Tracked enquiries': metric(summary.enquiries), 'Enquiry conversion': conversion,
    }).map(([name, value]) => {
      const box = node('div', '', 'rounded-lg border border-slate-700 p-3');
      box.append(node('dt', name, 'text-xs text-slate-300'), node('dd', value, 'text-xl font-semibold mt-1'));
      return box;
    }));
    statsStatus.textContent = visits ? '' : 'No opted-in sessions have been measured yet.';
  } catch (error) {
    statsStatus.textContent = error.message;
  }
}

document.addEventListener('asm-admin-ready', () => {
  loadInbox();
  loadAnalytics();
});
refresh.addEventListener('click', () => {
  loadInbox();
  loadAnalytics();
});
