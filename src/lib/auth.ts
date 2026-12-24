/**
 * Authentication boundary for MeetingOS (client side).
 *
 * The screens call the /api/auth/* route handlers, which talk to Supabase
 * Auth on the server. Session tokens live in HttpOnly cookies set by those
 * handlers; the browser never handles them directly.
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
  /** Where to go once the address is confirmed. */
  next?: string;
}

export interface ResetPasswordInput {
  password: string;
}

export type AuthErrorCode =
  | "invalid-credentials"
  | "email-exists"
  | "email-not-confirmed"
  | "invalid-link"
  | "email-delivery-unavailable"
  | "rate-limited"
  | "network"
  | "not-configured";

export type AuthResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; code: AuthErrorCode | (string & {}); message: string };

export interface AuthGateway {
  /** `setup`: this account was created but never set up. */
  signIn(input: SignInInput): Promise<AuthResult<{ setup?: boolean; startPage?: string }>>;
  /** The two-step code, after signIn answered "mfa-required". */
  answerCode(code: string): Promise<AuthResult<{ setup?: boolean; startPage?: string }>>;
  /** Demo Mode entry — env-gated server-side, isolated sample data only. */
  demoSignIn(): Promise<AuthResult>;
  signUp(input: SignUpInput): Promise<AuthResult>;
  requestPasswordReset(email: string): Promise<AuthResult>;
  resetPassword(input: ResetPasswordInput): Promise<AuthResult>;
  resendVerification(email: string, next?: string): Promise<AuthResult>;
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
  answerCode(code) {
    return post("/api/auth/mfa", { code });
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
  resendVerification(email, next) {
    return post("/api/auth/resend-verification", { email, next });
  },
};
