import "server-only";
import "@/server/env";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { username } from "better-auth/plugins";
import { brand } from "@/config/brand";
import { db } from "@/server/db";
import { nafathMock } from "@/server/identity/nafath-mock-plugin";
import { emailService } from "@/server/services/email";
import { PASSWORD_MIN_LENGTH, hashPassword, verifyPassword } from "./password";

export const auth = betterAuth({
  appName: brand.unitName,
  database: prismaAdapter(db, { provider: "mysql" }),
  // Profile and account self-service is handled by the portal's own audited actions.
  disabledPaths: [
    "/sign-up/email",
    "/is-username-available",
    "/update-user",
    "/change-email",
    "/delete-user",
    "/set-password",
    "/link-social",
    "/unlink-account",
  ],
  telemetry: { enabled: false },
  emailAndPassword: {
    enabled: true,
    // No public sign-up: accounts are created by the super admin only.
    disableSignUp: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    password: { hash: hashPassword, verify: verifyPassword },
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await emailService.send({
        to: user.email,
        subject: `إعادة تعيين كلمة المرور — ${brand.unitName}`,
        text: `لإعادة تعيين كلمة المرور افتح الرابط التالي خلال ساعة:\n${url}`,
      });
    },
    onPasswordReset: async ({ user }) => {
      await db.user.update({ where: { id: user.id }, data: { mustChangePassword: false } });
      await db.auditLog.create({
        data: { actorId: user.id, action: "auth.password_reset", entityType: "User", entityId: user.id },
      });
    },
  },
  user: {
    additionalFields: {
      role: { type: "string", input: false, required: true },
      associationId: { type: "string", input: false, required: false },
      nationalId: { type: "string", input: false, required: false },
      mustChangePassword: { type: "boolean", input: false, required: false },
      isActive: { type: "boolean", input: false, required: false },
    },
  },
  session: {
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 60,
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/username": { window: 60, max: 5 },
      // Association accounts sign in with their email (D-149).
      "/sign-in/email": { window: 60, max: 5 },
      "/request-password-reset": { window: 300, max: 3 },
      "/reset-password": { window: 300, max: 5 },
      "/change-password": { window: 300, max: 5 },
    },
  },
  databaseHooks: {
    session: {
      create: {
        // Deactivated accounts cannot obtain a session by any sign-in method.
        before: async (session) => {
          const user = await db.user.findUnique({ where: { id: session.userId }, select: { isActive: true } });
          return user?.isActive === true;
        },
        after: async (session) => {
          await db.user.update({ where: { id: session.userId }, data: { lastLoginAt: new Date() } });
          await db.auditLog.create({
            data: {
              actorId: session.userId,
              action: "auth.login",
              entityType: "Session",
              entityId: session.id,
              ip: session.ipAddress ?? null,
              userAgent: session.userAgent ?? null,
            },
          });
        },
      },
    },
  },
  plugins: [
    // Association accounts sign in with their licence number, which may be one or two digits (D-154).
    username({ minUsernameLength: 1, maxUsernameLength: 40, displayUsername: false }),
    // MOCK sign-in by national ID alone (SECURITY.md). Two independent conditions: NODE_ENV alone
    // must never be able to enable a passwordless sign-in. src/server/env.ts refuses to boot if
    // ENABLE_DEV_LOGIN is set on an https deployment.
    ...(process.env.NODE_ENV !== "production" && process.env.ENABLE_DEV_LOGIN === "1" ? [nafathMock()] : []),
    // Must stay last so server actions can set auth cookies.
    nextCookies(),
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
