import path from "node:path";
import pug from "pug";
import { Resend } from "resend";
import { z } from "zod";
import { APPNAME, type EmailTemplateNames, getEmailAssetUrls } from "../config/constants/email.js";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

const EMAIL_SCHEMA = z.string().trim().email();

const SYNTHETIC_DOMAIN_SUFFIXES = [
  ".example",
  ".test",
  ".invalid",
  ".localhost",
  "example.com",
  "example.net",
  "example.org",
];

/**
 * Validates that a recipient email address has a valid format before attempting delivery.
 */
export function isValidEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return EMAIL_SCHEMA.safeParse(email).success;
}

/**
 * Returns true for RFC-2606 / synthetic test domains that cannot receive live emails.
 */
export function isSyntheticEmailDomain(email: string): boolean {
  const atIdx = email.lastIndexOf("@");
  if (atIdx < 0) return false;
  const domain = email
    .slice(atIdx + 1)
    .trim()
    .toLowerCase();
  return SYNTHETIC_DOMAIN_SUFFIXES.some((suffix) => domain === suffix || domain.endsWith(suffix));
}

const TEMPLATES_DIR = path.resolve(process.cwd(), "assets/templates/emails");
const resendClient = env.RESEND_API_KEY?.trim() ? new Resend(env.RESEND_API_KEY.trim()) : null;

export function renderEmailTemplate(
  template: EmailTemplateNames,
  locals: Record<string, unknown>,
): string {
  const templatePath = path.join(TEMPLATES_DIR, `${template}.pug`);
  const assets = getEmailAssetUrls();
  return pug.renderFile(templatePath, {
    appName: APPNAME,
    ...assets,
    ...locals,
  });
}

export async function sendTemplatedEmail(
  to: string,
  subject: string,
  template: EmailTemplateNames,
  locals: Record<string, unknown>,
): Promise<{ delivered: boolean }> {
  const normalizedTo = to.trim();
  if (!isValidEmail(normalizedTo)) {
    logger.warn({ to, template }, "email_skipped_invalid_recipient");
    return { delivered: false };
  }

  const html = renderEmailTemplate(template, { subject, ...locals });

  if (!resendClient || env.NODE_ENV === "test") {
    logger.info({ to: normalizedTo, template, mode: "dev_fallback" }, "email_skipped_no_key");
    return { delivered: false };
  }

  if (env.NODE_ENV === "production" && isSyntheticEmailDomain(normalizedTo)) {
    logger.info({ to: normalizedTo, template }, "email_skipped_synthetic_domain");
    return { delivered: false };
  }

  try {
    const result = await resendClient.emails.send({
      from: `${APPNAME} <${env.RESEND_FROM_EMAIL}>`,
      to: [normalizedTo],
      subject,
      html,
    });

    if (result.error) {
      logger.warn({ to, template, reason: result.error.message }, "email_delivery_fallback");
      return { delivered: false };
    }

    logger.info({ to, template, id: result.data?.id }, "email_sent");
    return { delivered: true };
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : "unknown_email_error";
    logger.warn({ to, template, reason }, "email_delivery_fallback");
    return { delivered: false };
  }
}
