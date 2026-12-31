import { env, isProd } from "./env.js";
import { logger } from "./logger.js";

/**
 * Sends login codes and "new job" alerts to phones (MESSAGE_DRIVER).
 * - "whatsapp": WhatsApp Business through Meta's Cloud API, using approved templates.
 * - "msg91": SMS through MSG91 (Indian DLT-approved templates). Kept as a fallback.
 * - "log": prints them in the server log. Development and tests only (production refuses to start with it).
 * Tests can read the last code with lastLoggedCode().
 */
const lastCodes = new Map<string, string>();
const GRAPH = "https://graph.facebook.com/v21.0";

/** One WhatsApp template message. Numbers go without "+", e.g. 919876543210. */
async function sendWhatsAppTemplate(phone: string, template: string, components: unknown[]) {
  const res = await fetch(`${GRAPH}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${env.WHATSAPP_TOKEN!}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: phone.replace("+", ""),
      type: "template",
      template: { name: template, language: { code: env.WHATSAPP_TEMPLATE_LANG }, components },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    logger.error({ status: res.status, phoneLast4: phone.slice(-4), template }, "WhatsApp refused the message");
    throw new Error(`WhatsApp answered ${res.status}`);
  }
}

export async function sendOtpSms(phone: string, code: string): Promise<void> {
  // off: no WhatsApp/SMS provider yet (Center alone needs none; vendor and customer phone logins can't get a code)
  if (env.MESSAGE_DRIVER === "off") throw new Error("Phone login codes are switched off (MESSAGE_DRIVER=off)");
  if (env.MESSAGE_DRIVER === "log") {
    if (isProd) throw new Error("MESSAGE_DRIVER=log is not allowed in production");
    lastCodes.set(phone, code);
    if (env.NODE_ENV !== "test") logger.warn({ phoneLast4: phone.slice(-4) }, `DEV ONLY login code: ${code}`);
    return;
  }
  if (env.MESSAGE_DRIVER === "whatsapp") {
    // Authentication template: the code fills the body and the "Copy code" button.
    return sendWhatsAppTemplate(phone, env.WHATSAPP_OTP_TEMPLATE!, [
      { type: "body", parameters: [{ type: "text", text: code }] },
      { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
    ]);
  }
  // MSG91 OTP API: https://docs.msg91.com — mobile without "+", template must contain ##OTP##
  const res = await fetch(`https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(env.MSG91_OTP_TEMPLATE_ID!)}&mobile=${phone.replace("+", "")}&otp=${code}`, {
    method: "POST",
    headers: { authkey: env.MSG91_AUTH_KEY!, "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    logger.error({ status: res.status, phoneLast4: phone.slice(-4) }, "SMS provider refused the message");
    throw new Error("SMS failed");
  }
}

/** Test helper: the last code "sent" to this number by the log driver. */
export function lastLoggedCode(phone: string) {
  return lastCodes.get(phone);
}

/** True when "new job" messages can be sent (development log driver, or a real driver with its job template). */
export const jobSmsEnabled = () =>
  env.MESSAGE_DRIVER === "log" ||
  (env.MESSAGE_DRIVER === "whatsapp" && Boolean(env.WHATSAPP_NEW_JOB_TEMPLATE)) ||
  (env.MESSAGE_DRIVER === "msg91" && Boolean(env.MSG91_NEW_JOB_TEMPLATE_ID));

const lastJobSms: { phone: string; vars: Record<string, string> }[] = [];

/** "New job" message: WhatsApp utility template ({{1}} service, {{2}} area, {{3}} when) or MSG91 Flow (##service##, ##area##, ##when##). */
export async function sendJobSms(phone: string, vars: { service: string; area: string; when: string }): Promise<void> {
  if (env.MESSAGE_DRIVER === "off") return;
  if (env.MESSAGE_DRIVER === "log") {
    if (isProd) throw new Error("MESSAGE_DRIVER=log is not allowed in production");
    lastJobSms.push({ phone, vars });
    if (env.NODE_ENV !== "test") logger.warn({ phoneLast4: phone.slice(-4), ...vars }, "DEV ONLY job message");
    return;
  }
  if (env.MESSAGE_DRIVER === "whatsapp") {
    if (!env.WHATSAPP_NEW_JOB_TEMPLATE) throw new Error("No WhatsApp job template");
    return sendWhatsAppTemplate(phone, env.WHATSAPP_NEW_JOB_TEMPLATE, [
      { type: "body", parameters: [vars.service, vars.area, vars.when].map((text) => ({ type: "text", text: text || "-" })) },
    ]);
  }
  if (!env.MSG91_NEW_JOB_TEMPLATE_ID) throw new Error("No job SMS template");
  const res = await fetch("https://control.msg91.com/api/v5/flow", {
    method: "POST",
    headers: { authkey: env.MSG91_AUTH_KEY!, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ template_id: env.MSG91_NEW_JOB_TEMPLATE_ID, short_url: "0", recipients: [{ mobiles: phone.replace("+", ""), ...vars }] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`SMS provider answered ${res.status}`);
}

/** Test helper. */
export const sentJobSms = () => lastJobSms;
