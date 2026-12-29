import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { db } from "./db";

const times = { createdAt: "created_at", updatedAt: "updated_at" };

export const auth = betterAuth({
  database: prismaAdapter(db, { provider: "postgresql" }),
  // veřejná registrace je vypnutá, účty zakládá správce
  emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 10 },
  advanced: { database: { generateId: "uuid" } },
  user: { fields: { emailVerified: "email_verified", ...times } },
  session: { fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", ...times } },
  account: {
    fields: {
      userId: "user_id", accountId: "account_id", providerId: "provider_id",
      accessToken: "access_token", refreshToken: "refresh_token", idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at", refreshTokenExpiresAt: "refresh_token_expires_at", ...times,
    },
  },
  verification: { fields: { expiresAt: "expires_at", ...times } },
});
