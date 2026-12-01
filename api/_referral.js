export const REFERRAL_DISCOUNT = 1000;
export const REFERRER_CREDIT = 500;
export const RESTAURANT_PLAN = "Apna Baithak Restaurant Platform";

const plans = new Map([
  ["Plus", { base: 2999, extras: [999, 1499] }],
  ["Pro", { base: 5999, extras: [999, 1499, 1999] }],
  ["Premium", { base: 9999, extras: [999, 1499, 1999, 2499] }],
  [RESTAURANT_PLAN, { base: 50000, extras: [] }]
]);

export const normalizePhone = (value) => String(value ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
export const normalizeCode = (value) => String(value ?? "").trim().toUpperCase().slice(0, 40);

export function planBase(plan, addons = []) {
  const rule = plans.get(plan);
  if (!rule || !Array.isArray(addons)) return null;
  const amounts = new Set(addons.map((label) => Number(String(label).match(/\(\+₹([\d,]+)\)$/)?.[1].replace(/,/g, ""))));
  if (amounts.size !== addons.length || [...amounts].some((price) => !rule.extras.includes(price))) return null;
  return rule.base + [...amounts].reduce((total, value) => total + value, 0);
}

export async function quotePlan(sql, body) {
  const base = planBase(body.plan, body.addons);
  const phone = normalizePhone(body.phone);
  const code = normalizeCode(body.coupon);
  if (base === null) return { error: "Choose a valid plan and add-ons." };
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: "Enter a valid 10-digit mobile number." };
  let discount = 0;
  let referrerId = null;
  if (/^REF-[A-Z0-9]+$/.test(code)) {
    const [referrer] = await sql`SELECT id, phone FROM users WHERE UPPER(referral_code) = ${code} LIMIT 1`;
    if (!referrer || referrer.id === body.userId || normalizePhone(referrer.phone) === phone) {
      return { error: "Enter a valid referral code from another account." };
    }
    const [previous] = await sql`SELECT id FROM orders WHERE type = 'Plan Order'
      AND (RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = ${phone}
        OR user_id = ${body.userId || null}) LIMIT 1`;
    if (previous) return { error: "Referral discounts apply to your first website order." };
    discount = REFERRAL_DISCOUNT;
    referrerId = referrer.id;
  } else if (code) {
    if (body.plan === RESTAURANT_PLAN) return { error: "Only a valid referral code applies to this plan." };
    if (code === "FIRST250") discount = 250;
    else if (code === "WELCOME10") discount = Math.round(base / 10);
    else if (code === "REF500") discount = 500;
    else return { error: "That coupon or referral code isn't valid." };
  }
  return { base, total: base - discount, discount, phone, code, referrerId };
}
