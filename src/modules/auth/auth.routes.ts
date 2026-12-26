import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { RATE_LIMIT } from "../../config/constants/index.js";
import { ValidationError } from "../../lib/errors.js";
import { authenticate } from "../../middlewares/auth.js";
import { parseWithSchema } from "../../utils/zodHelper.js";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  resendOtpSchema,
  resetPasswordSchema,
  signupSchema,
  updateProfileSchema,
  verifyOtpSchema,
} from "./schema/auth.schema.js";
import {
  changeUserPassword,
  forgotPassword,
  getUserProfile,
  loginUser,
  logoutUser,
  refreshAuthToken,
  removeUserAvatar,
  resendSignupOtp,
  resetPassword,
  signupUser,
  updateUserProfile,
  uploadUserAvatar,
  verifySignupOtp,
} from "./services/auth.service.js";

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/signup",
    { config: { rateLimit: { max: RATE_LIMIT.AUTH_MAX, timeWindow: RATE_LIMIT.AUTH_WINDOW } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(signupSchema, request.body);
      const data = await signupUser(app, input);
      return reply.success(data, 201, "Verification code sent");
    },
  );

  app.post(
    "/verify-otp",
    { config: { rateLimit: { max: RATE_LIMIT.AUTH_MAX, timeWindow: RATE_LIMIT.AUTH_WINDOW } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(verifyOtpSchema, request.body);
      const data = await verifySignupOtp(app, input);
      return reply.success(data, 200, "Account verified");
    },
  );

  app.post(
    "/resend-otp",
    { config: { rateLimit: { max: RATE_LIMIT.AUTH_MAX, timeWindow: RATE_LIMIT.AUTH_WINDOW } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(resendOtpSchema, request.body);
      const data = await resendSignupOtp(input.email);
      return reply.success(data, 200, "Verification code resent");
    },
  );

  app.post(
    "/login",
    { config: { rateLimit: { max: RATE_LIMIT.AUTH_MAX, timeWindow: RATE_LIMIT.AUTH_WINDOW } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(loginSchema, request.body);
      const data = await loginUser(app, input);
      return reply.success(data);
    },
  );

  app.post("/refresh", async (request: FastifyRequest, reply: FastifyReply) => {
    const input = parseWithSchema(refreshSchema, request.body);
    const data = await refreshAuthToken(app, input.refreshToken);
    return reply.success(data);
  });

  app.post("/logout", async (request: FastifyRequest, reply: FastifyReply) => {
    const input = parseWithSchema(refreshSchema, request.body);
    await logoutUser(input.refreshToken);
    return reply.success({ loggedOut: true });
  });

  app.post(
    "/forgot-password",
    { config: { rateLimit: { max: RATE_LIMIT.AUTH_MAX, timeWindow: RATE_LIMIT.AUTH_WINDOW } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(forgotPasswordSchema, request.body);
      const data = await forgotPassword(input);
      return reply.success(data);
    },
  );

  app.post(
    "/reset-password",
    { config: { rateLimit: { max: RATE_LIMIT.AUTH_MAX, timeWindow: RATE_LIMIT.AUTH_WINDOW } } },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(resetPasswordSchema, request.body);
      const data = await resetPassword(input);
      return reply.success(data, 200, data.message);
    },
  );

  app.get(
    "/me",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const data = await getUserProfile(request.user.sub);
      return reply.success(data);
    },
  );

  app.patch(
    "/profile",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(updateProfileSchema, request.body);
      const data = await updateUserProfile(request.user.sub, input);
      return reply.success(data, 200, "Profile updated");
    },
  );

  app.post(
    "/change-password",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const input = parseWithSchema(changePasswordSchema, request.body);
      const data = await changeUserPassword(request.user.sub, input);
      return reply.success(data, 200, data.message);
    },
  );

  app.post(
    "/avatar",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const file = await request.file();
      if (!file) {
        throw new ValidationError("Select an image file to upload");
      }
      const buffer = await file.toBuffer();
      const data = await uploadUserAvatar(request.user.sub, buffer, file.mimetype);
      return reply.success(data, 200, "Profile photo updated");
    },
  );

  app.delete(
    "/avatar",
    { preHandler: [authenticate] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const data = await removeUserAvatar(request.user.sub);
      return reply.success(data, 200, "Profile photo removed");
    },
  );
}
