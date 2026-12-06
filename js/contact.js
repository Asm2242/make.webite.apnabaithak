import { analyticsAttribution, makeId } from './analytics.js';
import { budgets, intents, plans, services, timelines } from './project-options.js';

const form = document.querySelector('#project-enquiry');
const button = document.querySelector('#submit-enquiry');
const response = document.querySelector('#enquiry-result');
const params = new URLSearchParams(location.search);
const cases = {
  'apna-baithak': ['Apna Baithak', 'https://apnabaithak.com/'],
  'anandi-devi': ['Anandi Devi School', 'https://anandi-svmic.vercel.app/'],
  'digital-pathshala': ['Digital Pathshala', 'https://digitalpathshalastp.vercel.app/'],
  physics: ['Physics with Mr. Rajpoot', 'https://shivdatt-rajpoot-physics.vercel.app/'],
  'asm-electronics': ['ASM Electronics', 'https://asm-technologies-store.vercel.app/'],
  'asm-engineering': ['ASM Engineering', 'https://asm-technologies-steel.vercel.app/'],
};
const projectParam = (params.get('project') || '').trim();
let project = /^[a-z\d]+(?:-[a-z\d]+)*$/.test(projectParam) && projectParam.length <= 60 ? projectParam : '';
let lastDraft = '';
let enquiryId = '';

function options(select, pairs) {
  select.append(...pairs.map(([id, label]) => new Option(label, id)));
}

for (const [name, pairs] of Object.entries({ service: services, budget: budgets, timeline: timelines, plan: plans })) {
  const input = form.elements.namedItem(name);
  options(input, pairs);
  const raw = params.get(name);
  if (pairs.some(([id]) => id === raw)) input.value = raw;
}
const intent = params.get('intent') || params.get('type');
if (intents.some(([id]) => id === intent)) form.elements.intent.value = intent;

function showProject() {
  const badge = document.querySelector('#project-context');
  badge.hidden = !project;
  badge.textContent = project ? 'Project reference: ' + (cases[project]?.[0] || project.replaceAll('-', ' ')) : '';
}
showProject();

function setStatus(message, level) {
  response.textContent = message;
  response.dataset.level = level;
  if (level !== 'pending') response.focus();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (button.disabled) return;
  const values = Object.fromEntries(new FormData(form));
  const payload = { ...values, project, consent: form.elements.consent.checked, analytics: analyticsAttribution() };
  for (const name of ['description', 'name', 'email', 'business', 'phone']) payload[name] = String(payload[name] || '').trim();
  if (payload.description.length < 20 || payload.name.length < 2) {
    setStatus('Enter your name and write at least 20 characters about your project.', 'error');
    return;
  }
  const unique = JSON.stringify({ ...payload, analytics: null });
  if (unique !== lastDraft || !enquiryId) {
    enquiryId = makeId();
    lastDraft = unique;
  }
  payload.id = enquiryId;
  button.disabled = true;
  setStatus('Sending your enquiry…', 'pending');
  try {
    const request = await fetch('/api/enquiries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    const data = await request.json().catch(() => ({}));
    if (!request.ok || !data.ok || data.id !== enquiryId) {
      setStatus(data.message || 'We couldn’t confirm your enquiry. Try again or contact us by email or WhatsApp.', 'error');
      return;
    }
    setStatus('Your enquiry was received. Reference ' + enquiryId.split('-')[0].toUpperCase() + '.', 'success');
    enquiryId = '';
    lastDraft = '';
    form.reset();
    project = '';
    showProject();
  } catch {
    setStatus('We couldn’t confirm your enquiry. Your answers are still here. Try again or contact us directly.', 'error');
  } finally {
    button.disabled = false;
  }
});

const guide = document.querySelector('#guide-form');
const language = document.querySelector('#guide-language');
const goal = document.querySelector('#guide-goal');
const budget = document.querySelector('#guide-budget');
const output = document.querySelector('#guide-output');
options(budget, budgets);
budget.value = 'undecided';

const copy = {
  en: {
    intro: 'Get a starting recommendation in English, Hindi or Hinglish. This guide uses predefined rules to match your answers to published packages and examples.',
    budget: 'Estimated budget', goal: 'What do you want to build?', placeholder: 'For example, an online menu with delivery and payment.',
    submit: 'See a recommended starting point', use: 'Use this in my enquiry', live: 'View live example', packages: 'See published packages',
    custom: 'Request a custom quote', first: 'Suggested starting point',
    restaurant: 'The restaurant package includes ordering, customer, admin and rider experiences. Check current inclusions before committing.',
    restaurantBudget: 'The published package is ₹50,000. Share your essential ordering features for a scoped quote.',
    customCopy: 'Share the essential features, user roles and any existing systems. A quote depends on the agreed scope.',
    chatbot: 'Share your intended channels, supported languages and how enquiries should reach your team. Provider access and pricing can be confirmed during scoping.',
    brochure: 'Start with a business website for your services and contact details. Compare page limits and hosting in the published packages.',
    richer: 'Compare Pro and Premium for a larger site or add-ons. Final pricing depends on your agreed requirements.',
  },
  hi: {
    intro: 'अंग्रेज़ी, हिन्दी या हिंग्लिश में सुझाव पाएं। यह गाइड तय नियमों से आपके जवाबों को प्रकाशित पैकेज और उदाहरणों से मिलाती है।',
    budget: 'अनुमानित बजट', goal: 'आप क्या बनवाना चाहते हैं?', placeholder: 'जैसे डिलीवरी और भुगतान के साथ ऑनलाइन मेन्यू।',
    submit: 'शुरुआती सुझाव देखें', use: 'इसे मेरे प्रोजेक्ट अनुरोध में जोड़ें', live: 'लाइव उदाहरण देखें', packages: 'पैकेज देखें',
    custom: 'कस्टम कोटेशन मांगें', first: 'शुरुआती सुझाव',
    restaurant: 'रेस्टोरेंट पैकेज में ऑर्डरिंग, ग्राहक, एडमिन और डिलीवरी राइडर के अनुभव शामिल हैं। ऑर्डर से पहले शामिल सुविधाएं देखें।',
    restaurantBudget: 'प्रकाशित पैकेज ₹50,000 है। ज़रूरी ऑर्डर फ़ीचर बताकर कोटेशन मांगें।',
    customCopy: 'ज़रूरी फ़ीचर, उपयोगकर्ता भूमिकाएं और मौजूदा सिस्टम बताएं। कोटेशन तय हुए काम पर निर्भर है।',
    chatbot: 'ज़रूरी चैनल, भाषाएं और आपकी टीम को अनुरोध कैसे भेजे जाएं, यह बताएं। प्रदाता और उसकी कीमत तय करने में हम मदद कर सकते हैं।',
    brochure: 'अपनी सेवाओं और संपर्क जानकारी के लिए बिज़नेस वेबसाइट से शुरुआत करें। पैकेज में पेज सीमा और होस्टिंग देखें।',
    richer: 'बड़ी वेबसाइट या ऐड-ऑन के लिए Pro और Premium की तुलना करें। अंतिम कीमत तय हुई ज़रूरतों पर निर्भर है।',
  },
  hinglish: {
    intro: 'English, Hindi ya Hinglish mein suggestion paayen. Ye guide fixed rules se aapke answers ko published packages aur examples se match karti hai.',
    budget: 'Approximate budget', goal: 'Aap kya banwana chahte hain?', placeholder: 'Jaise online menu jisme delivery aur payment ho.',
    submit: 'Starting suggestion dekhein', use: 'Meri enquiry mein add karein', live: 'Live example dekhein', packages: 'Packages dekhein',
    custom: 'Custom quotation maangein', first: 'Starting suggestion',
    restaurant: 'Restaurant package mein ordering, customer, admin aur rider experiences shamil hain. Order se pehle current inclusions dekhein.',
    restaurantBudget: 'Published package ₹50,000 hai. Jo ordering features zaroori hain, unhe share karke scoped quote maangein.',
    customCopy: 'Zaroori features, user roles aur existing systems batayein. Quote agreed scope ke hisaab se hoga.',
    chatbot: 'Channels, languages aur enquiries team tak kaise pahunchni chahiye, ye share karein. Provider access aur pricing scope ke waqt confirm hogi.',
    brochure: 'Apni services aur contact details ke liye business website se shuru karein. Page limits aur hosting package mein dekhein.',
    richer: 'Badi site ya add-ons ke liye Pro aur Premium compare karein. Final pricing agreed requirements par depend karegi.',
  },
};
const patterns = [
  ['restaurant-ordering', /restaurant|restro|food order|rider|dhaba|khana|delivery menu|रेस्टोरेंट|रेस्तरां|ढाबा|खाना/i, 'apna-baithak'],
  ['ai-chatbot', /chatbot|ai assistant|whatsapp bot|चैटबॉट|एआई/i, ''],
  ['ecommerce', /e.?commerce|online shop|shopping|product catalog|cart|dukaan|दुकान|ऑनलाइन स्टोर|बिक्री/i, 'asm-electronics'],
  ['business-dashboards', /dashboard|inventory|stock management|crm|डैशबोर्ड|इन्वेंटरी/i, 'apna-baithak'],
  ['api-automation', /\bapi\b|automat|integration|एकीकरण|ऑटोमेशन/i, ''],
  ['website-redesign', /redesign|revamp|modernis|revise|पुरानी वेबसाइट/i, 'asm-engineering'],
  ['maintenance', /maintenance|updates|hosting help|fix bug|मेंटेनेंस/i, ''],
  ['seo', /\bseo\b|google ranking|search visibility|सर्च/i, ''],
  ['custom-web-apps', /software|platform|web app|portal|सॉफ्टवेयर|पोर्टल|ऐप/i, 'apna-baithak'],
];
const budgetTranslations = {
  hi: ['₹5,000 से कम', '₹5,000–₹15,000', '₹15,000–₹50,000', '₹50,000 या अधिक', 'अभी तय नहीं'],
  hinglish: ['₹5,000 se kam', '₹5,000–₹15,000', '₹15,000–₹50,000', '₹50,000 ya zyada', 'Abhi decide nahi'],
};

function setLanguage() {
  const strings = copy[language.value];
  document.querySelector('#guide-intro').textContent = strings.intro;
  document.querySelector('#guide-budget-label').textContent = strings.budget;
  document.querySelector('#guide-goal-label').textContent = strings.goal;
  document.querySelector('#guide-submit').textContent = strings.submit;
  goal.placeholder = strings.placeholder;
  Array.from(budget.options).forEach((option, index) => {
    option.textContent = budgetTranslations[language.value]?.[index] || budgets[index][1];
  });
  if (!output.hidden) renderSuggestion(false);
}
language.addEventListener('change', setLanguage);

function detect(value) {
  const [service, , example] = patterns.find(([, pattern]) => pattern.test(value)) || [];
  if (service) return { service, example };
  if (/school|coaching|academy|tuition|पाठशाला|स्कूल|शिक्षा/i.test(value)) {
    return { service: 'website-development', example: 'digital-pathshala' };
  }
  return { service: 'website-development', example: 'asm-engineering' };
}

function renderSuggestion(focus) {
  const strings = copy[language.value];
  const description = goal.value.trim();
  const { service, example } = detect(description);
  let plan = 'Custom quotation';
  let guidance = service === 'ai-chatbot' ? strings.chatbot : strings.customCopy;
  if (service === 'restaurant-ordering') {
    if (['under-5000', '5000-15000', '15000-50000'].includes(budget.value)) {
      guidance = strings.restaurantBudget;
    } else {
      plan = 'Apna Baithak Restaurant Platform';
      guidance = strings.restaurant;
    }
  } else if (service === 'website-development') {
    const larger = /multiple page|forms|booking|bada|अधिक|फॉर्म/i.test(description);
    plan = larger && budget.value !== 'under-5000' ? 'Pro' : 'Plus';
    guidance = larger ? strings.richer : strings.brochure;
  }
  const prices = { Plus: '₹2,999', Pro: '₹5,999', 'Apna Baithak Restaurant Platform': '₹50,000' };
  const title = document.createElement('h3');
  title.textContent = strings.first + ': ' + (prices[plan] ? plan + ' · ' + prices[plan] : strings.custom);
  const detail = document.createElement('p');
  detail.textContent = guidance;
  const links = document.createElement('div');
  links.className = 'actions';
  const pricing = document.createElement('a');
  pricing.href = '/pricing.html';
  pricing.textContent = strings.packages;
  links.append(pricing);
  if (cases[example]) {
    const live = document.createElement('a');
    live.href = cases[example][1];
    live.textContent = strings.live + ' · ' + cases[example][0];
    links.append(live);
  }
  const use = document.createElement('button');
  use.type = 'button';
  use.className = 'button button-primary';
  use.dataset.asmTrack = 'guide-to-enquiry';
  use.textContent = strings.use;
  use.addEventListener('click', () => {
    form.elements.service.value = service;
    form.elements.plan.value = plan;
    form.elements.budget.value = budget.value;
    if (!form.elements.description.value.trim()) form.elements.description.value = description;
    if (!project) project = example;
    showProject();
    document.querySelector('#enquiry').scrollIntoView({ block: 'start' });
    form.elements.description.focus({ preventScroll: true });
  });
  output.lang = language.value === 'hi' ? 'hi' : 'en';
  output.replaceChildren(title, detail, links, use);
  output.hidden = false;
  if (focus) output.focus();
}

guide.addEventListener('submit', event => {
  event.preventDefault();
  renderSuggestion(true);
});
