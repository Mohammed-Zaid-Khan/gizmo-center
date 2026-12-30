import nodemailer from "nodemailer";
import { env, isProd } from "./env.js";
import { logger } from "./logger.js";

export type Mail = { to: string; subject: string; text: string };

/** Mails "sent" while testing. */
export const outbox: Mail[] = [];

function createTransport() {
  if (env.SMTP_URL) return nodemailer.createTransport(env.SMTP_URL);
  if (!env.SMTP_HOST) return null;
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    // true = encrypted from the start (port 465); otherwise the connection is upgraded (port 587)
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === "true" : env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
}
export const transport = createTransport();
const from = env.SMTP_FROM ? { name: env.SMTP_FROM_NAME, address: env.SMTP_FROM } : env.MAIL_FROM;

export async function sendMail(mail: Mail) {
  if (env.NODE_ENV === "test") return void outbox.push(mail);
  if (transport) return void (await transport.sendMail({ from, ...mail }));
  if (isProd) return logger.error("No email was sent: set SMTP_HOST (or SMTP_URL) to turn on account emails");
  // local development without a mail server: show the mail in this terminal
  console.log(`\n--- email (not sent, no mail server is set) ---\nTo: ${mail.to}\n${mail.subject}\n\n${mail.text}\n---\n`);
}
