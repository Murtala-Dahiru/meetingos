/**
 * Authentication boundary for MeetingOS.
 *
 * Phase 2 connects the Phase 1 screens to a real backend: the gateway below
 * calls the /api/auth/* route handlers (sessions live in HttpOnly cookies,
 * accounts in the MeetingOS database). The screens and their validation are
 * unchanged — this file remains the single seam.
 *
 * Blocked in this environment: password-reset emails and email verification
 * require an email delivery provider (SMTP/transactional email), which is not
 * configured. Those flows return `email-delivery-unavailable` with honest
 * copy instead of pretending to send mail.
 */

export interface SignInInput {
  email: string;
  password: string;
  remember: boolean;
}

export interface SignUpInput {
  name: string;
  email: string;
  password: string;
}

export interface ResetPasswordInput {
  token: string;
  password: string;
}

export type AuthErrorCode =
  | "invalid-credentials"
  | "email-exists"
  | "email-delivery-unavailable"
  | "rate-limited"
  | "network"
  | "not-configured";

export type AuthResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; code: AuthErrorCode; message: string };

export interface AuthGateway {
  signIn(input: SignInInput): Promise<AuthResult>;
  /** Demo Mode entry — env-gated server-side, isolated sample data only. */
  demoSignIn(): Promise<AuthResult>;
  signUp(input: SignUpInput): Promise<AuthResult>;
  requestPasswordReset(email: string): Promise<AuthResult>;
  resetPassword(input: ResetPasswordInput): Promise<AuthResult>;
  resendVerification(email: string): Promise<AuthResult>;
}

async function post<T>(path: string, body: unknown): Promise<AuthResult<T>> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as
      | (AuthResult<T> & { ok: boolean })
      | null;
    if (payload && typeof payload.ok === "boolean") {
      return payload;
    }
    return {
      ok: false,
      code: "network",
      message: "The sign-in service didn't respond. Check your connection and try again.",
    };
  } catch {
    return {
      ok: false,
      code: "network",
      message: "Couldn't reach the sign-in service. Check your connection and try again.",
    };
  }
}

export const authGateway: AuthGateway = {
  signIn(input) {
    return post("/api/auth/sign-in", input);
  },
  demoSignIn() {
    return post("/api/auth/demo-sign-in", {});
  },
  signUp(input) {
    return post("/api/auth/sign-up", input);
  },
  requestPasswordReset(email) {
    return post("/api/auth/forgot-password", { email });
  },
  resetPassword(input) {
    return post("/api/auth/reset-password", input);
  },
  resendVerification(email) {
    return post("/api/auth/resend-verification", { email });
  },
};
