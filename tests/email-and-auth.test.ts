import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { EmailTemplateNames } from "../src/config/constants/email.js";
import {
  isSyntheticEmailDomain,
  isValidEmail,
  renderEmailTemplate,
  sendTemplatedEmail,
} from "../src/lib/email.js";
import { prisma } from "../src/lib/prisma.js";

describe("email templates & sender", () => {
  it("renders otp, welcome, password_reset, and risk_alert templates with app logo", () => {
    const otpHtml = renderEmailTemplate(EmailTemplateNames.WELCOME_OTP, {
      fullName: "Ada Lovelace",
      otpCode: "654321",
      expiryMinutes: 15,
    });
    expect(otpHtml).toContain("Ark Treasury");
    expect(otpHtml).toContain("654321");
    expect(otpHtml).toContain("<img");

    const welcomeHtml = renderEmailTemplate(EmailTemplateNames.WELCOME, {
      fullName: "Ada Lovelace",
      appUrl: "http://localhost:3000/dashboard",
    });
    expect(welcomeHtml).toContain("Welcome to Ark Treasury");
    expect(welcomeHtml).toContain("http://localhost:3000/dashboard");

    const resetHtml = renderEmailTemplate(EmailTemplateNames.PASSWORD_RESET, {
      fullName: "Ada Lovelace",
      resetToken: "token-abc-123",
      resetUrl: "http://localhost:3000/reset-password?token=token-abc-123",
      expiryMinutes: 15,
    });
    expect(resetHtml).toContain("token-abc-123");
    expect(resetHtml).toContain("15 minutes");

    const alertHtml = renderEmailTemplate(EmailTemplateNames.RISK_ALERT, {
      alertTitle: "Low liquidity alert",
      ruleLabel: "Low Liquidity Floor",
      accountName: "Alpha Commodities",
      accountMask: "*1234",
      message: "Estimated balance dropped below floor",
      reference: "TX-REF-99",
      triggeredAtWat: "21 Dec 2026 09:30 WAT",
      alertsUrl: "http://localhost:3000/alerts",
    });
    expect(alertHtml).toContain("Low liquidity alert");
    expect(alertHtml).toContain("Alpha Commodities (*1234)");
    expect(alertHtml).toContain("TX-REF-99");

    const batchAlertHtml = renderEmailTemplate(EmailTemplateNames.RISK_ALERT, {
      alertTitle: "Risk Alert Summary — Import Batch",
      message: "3 risk alerts triggered across 2 monitored accounts during this import.",
      accountSummaries: [
        {
          accountLabel: "Alpha Commodities (*1234)",
          totalAlerts: 2,
          lowLiquidityCount: 1,
          largeOutgoingCount: 1,
          latestMessage: "Estimated balance dropped below floor",
          latestReference: "TXN062",
          latestTriggeredAtWat: "29 Dec 2026 12:30 WAT",
        },
        {
          accountLabel: "Horizon Trading (*5678)",
          totalAlerts: 1,
          lowLiquidityCount: 0,
          largeOutgoingCount: 1,
          latestMessage: "Outgoing transfer exceeded threshold",
          latestReference: "HB064",
          latestTriggeredAtWat: "30 Dec 2026 14:15 WAT",
        },
      ],
      alertsUrl: "http://localhost:3000/alerts",
    });
    expect(batchAlertHtml).toContain("Alpha Commodities (*1234)");
    expect(batchAlertHtml).toContain("Horizon Trading (*5678)");
    expect(batchAlertHtml).toContain("TXN062");
    expect(batchAlertHtml).toContain("HB064");
  });

  it("validates recipient email format and skips invalid emails", async () => {
    expect(isValidEmail("operator@arktreasury.example")).toBe(true);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(isValidEmail("")).toBe(false);

    expect(isSyntheticEmailDomain("operator@arktreasury.example")).toBe(true);
    expect(isSyntheticEmailDomain("qa@bank-a.test")).toBe(true);
    expect(isSyntheticEmailDomain("user@gmail.com")).toBe(false);

    const res = await sendTemplatedEmail(
      "invalid-email",
      "Test Subject",
      EmailTemplateNames.WELCOME,
      { fullName: "Test User", appUrl: "http://localhost:3000/dashboard" },
    );
    expect(res.delivered).toBe(false);
  });

  it("skips live Resend delivery cleanly in test environment", async () => {
    const res = await sendTemplatedEmail(
      "test@arktreasury.example",
      "Test Subject",
      EmailTemplateNames.WELCOME,
      { fullName: "Test User", appUrl: "http://localhost:3000/dashboard" },
    );
    expect(res.delivered).toBe(false);
  });
});

describe("auth email flows integration", () => {
  const testEmail = `email-flow-${Date.now()}@arktreasury.example`;
  const initialPassword = "Password1!";
  const resetPasswordValue = "Password2!";
  const changedPasswordValue = "Password3!";

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { actorEmail: testEmail } });
    await prisma.user.deleteMany({ where: { email: testEmail } });
  });

  it("completes signup -> resend OTP -> verify OTP -> login -> forgot/reset -> change password", async () => {
    const app = await buildApp();

    const signupRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/signup",
      payload: {
        email: testEmail,
        password: initialPassword,
        fullName: "Test Operator",
        organizationName: "Test Treasury Ltd",
      },
    });
    expect(signupRes.statusCode).toBe(201);
    const signupBody = signupRes.json() as {
      success: boolean;
      data: { email: string; devOtp?: string };
    };
    expect(signupBody.data.devOtp).toMatch(/^\d{6}$/);

    const resendRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/resend-otp",
      payload: { email: testEmail },
    });
    expect(resendRes.statusCode).toBe(200);
    const resendBody = resendRes.json() as {
      success: boolean;
      data: { devOtp?: string };
    };
    const otp = resendBody.data.devOtp;
    expect(otp).toMatch(/^\d{6}$/);

    const verifyRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/verify-otp",
      payload: { email: testEmail, otp },
    });
    expect(verifyRes.statusCode).toBe(200);
    const verifyBody = verifyRes.json() as {
      success: boolean;
      data: { accessToken: string };
    };
    expect(verifyBody.data.accessToken).toBeTruthy();

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: testEmail, password: initialPassword },
    });
    expect(loginRes.statusCode).toBe(200);

    const forgotRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/forgot-password",
      payload: { email: testEmail },
    });
    expect(forgotRes.statusCode).toBe(200);
    const forgotBody = forgotRes.json() as {
      success: boolean;
      data: { devResetToken?: string };
    };
    expect(forgotBody.data.devResetToken).toBeTruthy();

    const resetRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/reset-password",
      payload: {
        token: forgotBody.data.devResetToken,
        newPassword: resetPasswordValue,
      },
    });
    expect(resetRes.statusCode).toBe(200);

    const loginAfterResetRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: testEmail, password: resetPasswordValue },
    });
    expect(loginAfterResetRes.statusCode).toBe(200);
    const loginAfterResetBody = loginAfterResetRes.json() as {
      success: boolean;
      data: { accessToken: string };
    };

    const changeRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/change-password",
      headers: {
        Authorization: `Bearer ${loginAfterResetBody.data.accessToken}`,
      },
      payload: {
        currentPassword: resetPasswordValue,
        newPassword: changedPasswordValue,
      },
    });
    expect(changeRes.statusCode).toBe(200);

    await app.close();
  });
});
