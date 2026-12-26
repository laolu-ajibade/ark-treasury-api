import { env } from "../env.js";

export enum EmailTemplateNames {
  WELCOME_OTP = "otp",
  PASSWORD_RESET = "password_reset",
  WELCOME = "welcome",
  RISK_ALERT = "risk_alert",
}

export const APPNAME = "Ark Treasury";
export const OTP_EXPIRY_MINUTES = 15;
export const PASSWORD_RESET_EXPIRY_MINUTES = 15;
export const REFRESH_TOKEN_EXPIRY_MS = 24 * 60 * 60 * 1000;

export function getEmailAssetUrls(): { frontendUrl: string; logoUrl: string } {
  const frontendUrl = env.FRONTEND_URL.replace(/\/+$/, "");
  return {
    frontendUrl,
    logoUrl: `${frontendUrl}/icon.png`,
  };
}
