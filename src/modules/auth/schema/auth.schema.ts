import { z } from "zod";

export const signupSchema = z.object({
  email: z.string().email("Valid email is required").trim().toLowerCase(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  fullName: z.string().min(2, "Full name is required").max(100).trim(),
  organizationName: z.string().max(120).trim().optional(),
});

export const verifyOtpSchema = z.object({
  email: z.string().email("Valid email is required").trim().toLowerCase(),
  otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit verification code"),
});

export const resendOtpSchema = z.object({
  email: z.string().email("Valid email is required").trim().toLowerCase(),
});

export const loginSchema = z.object({
  email: z.string().email("Valid email is required").trim().toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});

export const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must be at most 100 characters"),
  businessName: z
    .string()
    .trim()
    .min(2, "Business name must be at least 2 characters")
    .max(120, "Business name must be at most 120 characters"),
  email: z.string().trim().email("Valid email is required").toLowerCase(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .regex(/[A-Z]/, "New password must include an uppercase letter")
    .regex(/[a-z]/, "New password must include a lowercase letter")
    .regex(/\d/, "New password must include a number")
    .regex(/[^A-Za-z0-9]/, "New password must include a special character"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(1, "Reset token is required"),
  newPassword: z
    .string()
    .min(8, "New password must be at least 8 characters")
    .regex(/[A-Z]/, "New password must include an uppercase letter")
    .regex(/[a-z]/, "New password must include a lowercase letter")
    .regex(/\d/, "New password must include a number")
    .regex(/[^A-Za-z0-9]/, "New password must include a special character"),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;
export type ResendOtpInput = z.infer<typeof resendOtpSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
