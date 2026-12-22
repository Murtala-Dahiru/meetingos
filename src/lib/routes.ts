/**
 * Central route map for MeetingOS.
 *
 * Always navigate through these constants so route changes stay refactors,
 * not grep exercises. The eight product modules live under the authenticated
 * app; Meeting Workspace is a contextual route inside a specific meeting.
 */
export const routes = {
  // Marketing
  home: "/",
  // Authentication
  signIn: "/sign-in",
  signUp: "/sign-up",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  verifyEmail: "/verify-email",
  // Onboarding
  onboarding: "/onboarding",
  // App modules
  app: {
    home: "/home",
    inbox: "/inbox",
    calendar: "/calendar",
    meetings: "/meetings",
    meetingWorkspace: (meetingId: string) => `/meetings/${meetingId}`,
    booking: (slug: string) => `/book/${slug}`,
    memory: "/memory",
    people: "/people",
  },
  // Organization & settings
  settings: {
    root: "/settings",
    profile: "/settings/profile",
    appearance: "/settings/appearance",
    notifications: "/settings/notifications",
    organization: "/settings/organization",
    members: "/settings/members",
    integrations: "/settings/integrations",
    security: "/settings/security",
    scheduling: "/settings/scheduling",
  },
} as const;

export type RouteMap = typeof routes;
