import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { verifyOtpSchema } from "@/types/schemas";

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: { signIn: "/auth/login", error: "/auth/error" },
  providers: [
    CredentialsProvider({
      name: "Phone OTP",
      credentials: {
        phone: { label: "Phone", type: "text" },
        otp: { label: "OTP", type: "text" },
        totp: { label: "TOTP", type: "text" },
        challengeToken: { label: "Challenge Token", type: "text" },
      },
      async authorize(credentials) {
        const parsed = verifyOtpSchema.safeParse(credentials);
        if (!parsed.success) return null;
        // TODO: verify OTP from Redis and load user from DB
        const user = { id: "placeholder-id", phone: parsed.data.phone, name: "STELLAR User" };

        // TODO: load TOTP state for the user from DB
        const totpEnabled = false;
        if (totpEnabled) {
          const totpCode = credentials?.totp?.trim();
          const challengeToken = credentials?.challengeToken?.trim();
          if (!totpCode || !challengeToken) return null;
          // TODO: validate challengeToken (issued after OTP verification) and
          // verify totpCode against the user's TOTP secret or an unused recovery code
          const isValidTotp = false;
          if (!isValidTotp) return null;
        }

        return { ...user, totpEnabled };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.phone = (user as { phone?: string }).phone;
        token.totpEnabled = (user as { totpEnabled?: boolean }).totpEnabled ?? false;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as { id?: string }).id = token.id as string;
        (session.user as { phone?: string }).phone = token.phone as string;
        (session.user as { totpEnabled?: boolean }).totpEnabled = Boolean(token.totpEnabled);
      }
      return session;
    },
  },
};