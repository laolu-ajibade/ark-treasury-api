import { randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import type { FastifyInstance } from "fastify";
import {
  APPNAME,
  EmailTemplateNames,
  OTP_EXPIRY_MINUTES,
  PASSWORD_RESET_EXPIRY_MINUTES,
  REFRESH_TOKEN_EXPIRY_MS,
  getEmailAssetUrls,
} from "../../../config/constants/email.js";
import {
  AUDIT_ACTION,
  AVATAR_UPLOAD,
  ENTITY_TYPE,
  USER_ROLE,
} from "../../../config/constants/index.js";
import { env } from "../../../config/env.js";
import { sendTemplatedEmail } from "../../../lib/email.js";
import {
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../../lib/errors.js";
import { logger } from "../../../lib/logger.js";
import { prisma } from "../../../lib/prisma.js";
import { uploadBufferToR2 } from "../../../lib/r2Client.js";
import { sha256 } from "../../../utils/hash.js";
import { recordAuditLog } from "../../audit/services/audit.service.js";
import type { AuthTokensResponseDto, AuthUserDto, LoginResultDto } from "../dto/auth.dto.js";
import type {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  ResetPasswordInput,
  SignupInput,
  UpdateProfileInput,
  VerifyOtpInput,
} from "../schema/auth.schema.js";

const OTP_TTL_MS = OTP_EXPIRY_MINUTES * 60 * 1000;
const PASSWORD_RESET_TTL_MS = PASSWORD_RESET_EXPIRY_MINUTES * 60 * 1000;

async function issueAndSendOtp(user: {
  id: string;
  email: string;
  fullName: string;
}): Promise<{ code: string; delivered: boolean }> {
  const code = String(randomInt(100_000, 1_000_000));
  await prisma.user.update({
    where: { id: user.id },
    data: {
      otpCode: code,
      otpExpiresAt: new Date(Date.now() + OTP_TTL_MS),
    },
  });

  const { delivered } = await sendTemplatedEmail(
    user.email,
    `${APPNAME} verification code`,
    EmailTemplateNames.WELCOME_OTP,
    {
      fullName: user.fullName,
      otpCode: code,
      expiryMinutes: OTP_EXPIRY_MINUTES,
    },
  );

  return { code, delivered };
}

function toAuthUserDto(user: {
  id: string;
  email: string;
  fullName: string;
  businessName: string;
  avatarUrl: string | null;
  role: string;
}): AuthUserDto {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    businessName: user.businessName,
    avatarUrl: user.avatarUrl,
    role: user.role,
  };
}

async function issueTokens(
  app: FastifyInstance,
  user: {
    id: string;
    email: string;
    fullName: string;
    businessName: string;
    avatarUrl: string | null;
    role: string;
  },
): Promise<AuthTokensResponseDto> {
  const accessToken = app.jwt.sign({
    sub: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
  });

  const rawRefreshToken = randomBytes(48).toString("hex");
  const tokenHash = sha256(rawRefreshToken);

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS),
    },
  });

  return {
    accessToken,
    refreshToken: rawRefreshToken,
    user: toAuthUserDto(user),
  };
}

export async function signupUser(
  _app: FastifyInstance,
  input: SignupInput,
): Promise<{ email: string; message: string; devOtp?: string; otpPreview?: string }> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new ConflictError("An account with this email already exists");
  }

  const passwordHash = await bcrypt.hash(input.password, 10);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      fullName: input.fullName,
      isVerified: false,
      ...(input.organizationName ? { businessName: input.organizationName } : {}),
      role: USER_ROLE.OPERATOR,
    },
  });

  await recordAuditLog(prisma, {
    actorId: user.id,
    actorEmail: user.email,
    action: AUDIT_ACTION.USER_SIGNUP,
    entityType: ENTITY_TYPE.USER,
    entityId: user.id,
    ...(input.organizationName
      ? { metadataJson: { organizationName: input.organizationName } }
      : {}),
  });

  const { code, delivered } = await issueAndSendOtp(user);
  const includeDevCode = env.NODE_ENV !== "production" && !delivered;
  return {
    email: user.email,
    message: "Verification code sent to your email",
    ...(includeDevCode ? { devOtp: code, otpPreview: code } : {}),
  };
}

export async function verifySignupOtp(
  app: FastifyInstance,
  input: VerifyOtpInput,
): Promise<AuthTokensResponseDto> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (
    !user ||
    !user.otpCode ||
    !user.otpExpiresAt ||
    user.otpExpiresAt < new Date() ||
    user.otpCode !== input.otp
  ) {
    throw new ValidationError("Invalid or expired 6-digit verification code");
  }

  const verifiedUser = await prisma.user.update({
    where: { id: user.id },
    data: {
      isVerified: true,
      otpCode: null,
      otpExpiresAt: null,
    },
  });

  const { frontendUrl } = getEmailAssetUrls();
  await sendTemplatedEmail(
    verifiedUser.email,
    `Welcome to ${APPNAME}`,
    EmailTemplateNames.WELCOME,
    {
      fullName: verifiedUser.fullName,
      appUrl: `${frontendUrl}/dashboard`,
    },
  );

  return issueTokens(app, verifiedUser);
}

export async function resendSignupOtp(
  email: string,
): Promise<{ email: string; message: string; devOtp?: string; otpPreview?: string }> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new NotFoundError("Account not found");
  }

  const { code, delivered } = await issueAndSendOtp(user);
  const includeDevCode = env.NODE_ENV !== "production" && !delivered;
  return {
    email: user.email,
    message: "A new verification code has been sent",
    ...(includeDevCode ? { devOtp: code, otpPreview: code } : {}),
  };
}

export async function loginUser(app: FastifyInstance, input: LoginInput): Promise<LoginResultDto> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) {
    throw new UnauthorizedError("Invalid email or password");
  }

  if (!user.isVerified) {
    const { code, delivered } = await issueAndSendOtp(user);
    const includeDevCode = env.NODE_ENV !== "production" && !delivered;
    return {
      requiresVerification: true,
      email: user.email,
      message: "Please verify your email with the 6-digit code sent to your inbox",
      ...(includeDevCode ? { devOtp: code, otpPreview: code } : {}),
    };
  }

  const hasLoggedInBefore = await prisma.auditLog.findFirst({
    where: {
      actorId: user.id,
      action: { in: [AUDIT_ACTION.USER_FIRST_LOGIN, AUDIT_ACTION.USER_LOGIN] },
    },
    select: { id: true },
  });

  if (!hasLoggedInBefore) {
    await recordAuditLog(prisma, {
      actorId: user.id,
      actorEmail: user.email,
      action: AUDIT_ACTION.USER_FIRST_LOGIN,
      entityType: ENTITY_TYPE.USER,
      entityId: user.id,
    });
  }

  const { frontendUrl } = getEmailAssetUrls();
  await sendTemplatedEmail(user.email, `Welcome back to ${APPNAME}`, EmailTemplateNames.WELCOME, {
    fullName: user.fullName,
    appUrl: `${frontendUrl}/dashboard`,
  });

  return issueTokens(app, user);
}

export async function forgotPassword(
  input: ForgotPasswordInput,
): Promise<{ message: string; devResetToken?: string }> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) {
    return {
      message: "If an account exists for that email, a password reset link has been sent.",
    };
  }

  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = sha256(rawToken);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      resetTokenHash: tokenHash,
      resetTokenExpiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    },
  });

  const { frontendUrl } = getEmailAssetUrls();
  const { delivered } = await sendTemplatedEmail(
    user.email,
    `Reset your ${APPNAME} password`,
    EmailTemplateNames.PASSWORD_RESET,
    {
      fullName: user.fullName,
      resetToken: rawToken,
      resetUrl: `${frontendUrl}/reset-password?token=${rawToken}`,
      expiryMinutes: PASSWORD_RESET_EXPIRY_MINUTES,
    },
  );

  const includeDevToken = env.NODE_ENV !== "production" && !delivered;
  return {
    message: "If an account exists for that email, a password reset link has been sent.",
    ...(includeDevToken ? { devResetToken: rawToken } : {}),
  };
}

export async function resetPassword(input: ResetPasswordInput): Promise<{ message: string }> {
  const tokenHash = sha256(input.token);
  const user = await prisma.user.findFirst({
    where: {
      resetTokenHash: tokenHash,
      resetTokenExpiresAt: { gt: new Date() },
    },
  });

  if (!user) {
    throw new ValidationError("Reset token is invalid or expired");
  }

  const newHash = await bcrypt.hash(input.newPassword, 10);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newHash,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
      },
    });
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog(tx, {
      actorId: user.id,
      actorEmail: user.email,
      action: AUDIT_ACTION.USER_PASSWORD_RESET,
      entityType: ENTITY_TYPE.USER,
      entityId: user.id,
    });
  });

  logger.info({ userId: user.id }, "password_reset_completed");
  return { message: "Password has been reset successfully" };
}

export async function refreshAuthToken(
  app: FastifyInstance,
  rawRefreshToken: string,
): Promise<AuthTokensResponseDto> {
  const tokenHash = sha256(rawRefreshToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
    throw new UnauthorizedError("Refresh token is invalid or expired");
  }

  await prisma.refreshToken.update({
    where: { id: stored.id },
    data: { revokedAt: new Date() },
  });

  return issueTokens(app, stored.user);
}

export async function logoutUser(rawRefreshToken: string): Promise<void> {
  const tokenHash = sha256(rawRefreshToken);
  await prisma.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getUserProfile(userId: string): Promise<AuthUserDto> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User not found");
  }
  return toAuthUserDto(user);
}

export async function updateUserProfile(
  userId: string,
  input: UpdateProfileInput,
): Promise<AuthUserDto> {
  const existingUser = await prisma.user.findUnique({ where: { id: userId } });
  if (!existingUser) {
    throw new NotFoundError("User not found");
  }

  if (input.email !== existingUser.email) {
    const emailTaken = await prisma.user.findFirst({
      where: {
        email: input.email,
        NOT: { id: userId },
      },
    });
    if (emailTaken) {
      throw new ConflictError("An account with this email already exists");
    }
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      fullName: input.name,
      businessName: input.businessName,
      email: input.email,
    },
  });

  await recordAuditLog(prisma, {
    actorId: updated.id,
    actorEmail: updated.email,
    action: AUDIT_ACTION.USER_PROFILE_UPDATED,
    entityType: ENTITY_TYPE.USER,
    entityId: updated.id,
  });

  logger.info({ userId: updated.id }, "profile_updated");
  return toAuthUserDto(updated);
}

export async function changeUserPassword(
  userId: string,
  input: ChangePasswordInput,
): Promise<{ message: string }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User not found");
  }

  const matches = await bcrypt.compare(input.currentPassword, user.passwordHash);
  if (!matches) {
    throw new ValidationError("Current password is incorrect");
  }

  const newHash = await bcrypt.hash(input.newPassword, 10);
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: newHash },
  });

  await recordAuditLog(prisma, {
    actorId: user.id,
    actorEmail: user.email,
    action: AUDIT_ACTION.USER_PASSWORD_CHANGED,
    entityType: ENTITY_TYPE.USER,
    entityId: user.id,
  });

  logger.info({ userId: user.id }, "password_changed");
  return { message: "Password updated successfully" };
}

export async function uploadUserAvatar(
  userId: string,
  fileBuffer: Buffer,
  mimeType: string,
): Promise<AuthUserDto> {
  if (!AVATAR_UPLOAD.ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new ValidationError("Upload a PNG, JPG, or WebP image for your profile photo");
  }
  if (fileBuffer.length === 0 || fileBuffer.length > AVATAR_UPLOAD.MAX_BYTES) {
    throw new ValidationError("Profile photo must be between 1 byte and 5 MB");
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User not found");
  }

  const ext = AVATAR_UPLOAD.EXT_BY_MIME[mimeType] ?? "png";
  const key = `ark-treasury/avatars/${user.id}-${Date.now()}.${ext}`;
  const avatarUrl = await uploadBufferToR2({
    key,
    body: fileBuffer,
    contentType: mimeType,
  });

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { avatarUrl },
  });

  await recordAuditLog(prisma, {
    actorId: updated.id,
    actorEmail: updated.email,
    action: AUDIT_ACTION.USER_AVATAR_UPDATED,
    entityType: ENTITY_TYPE.USER,
    entityId: updated.id,
  });

  logger.info({ userId: updated.id }, "avatar_updated");
  return toAuthUserDto(updated);
}

export async function removeUserAvatar(userId: string): Promise<AuthUserDto> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new NotFoundError("User not found");
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { avatarUrl: null },
  });

  logger.info({ userId: updated.id }, "avatar_removed");
  return toAuthUserDto(updated);
}
