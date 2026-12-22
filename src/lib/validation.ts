/**
 * Form validation rules shared by the auth screens and onboarding.
 * Each validator returns an error message, or null when the value is valid.
 */

const EMAIL_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export function validateEmail(value: string): string | null {
  const email = value.trim();
  if (!email) return "Enter your email address.";
  if (!EMAIL_PATTERN.test(email)) return "Enter a valid email address, like name@company.com.";
  return null;
}

export function validatePassword(value: string): string | null {
  if (!value) return "Enter a password.";
  if (value.length < 8) return "Use at least 8 characters.";
  if (!/[a-zA-Z]/.test(value) || !/[0-9]/.test(value)) {
    return "Include at least one letter and one number.";
  }
  return null;
}

export function validatePasswordMatch(password: string, confirm: string): string | null {
  if (!confirm) return "Re-enter your password.";
  if (password !== confirm) return "Passwords don't match.";
  return null;
}

export function validateName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter your full name.";
  if (name.length < 2) return "Your name needs at least 2 characters.";
  return null;
}

export function validateOrganizationName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Enter an organization name.";
  if (name.length < 2) return "Organization names need at least 2 characters.";
  if (name.length > 60) return "Keep organization names under 60 characters.";
  return null;
}

export function validateJoinCode(value: string): string | null {
  const code = value.trim();
  if (!code) return "Enter an invite code.";
  if (!/^[A-Z0-9]{6,10}$/i.test(code)) {
    return "Invite codes are 6–10 letters and numbers, like HX4K2P.";
  }
  return null;
}

export function validateRequired(value: string, label: string): string | null {
  return value.trim() ? null : `Enter ${label}.`;
}
