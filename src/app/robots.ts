import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/**
 * Keeps crawlers out of the app. Pages opened with a private link (invitations,
 * RSVP) are not listed here on purpose: they say "noindex" themselves, which a
 * crawler only reads if it may open them.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/", "/home", "/inbox", "/communicate", "/calendar", "/meetings", "/memory", "/people", "/settings", "/onboarding"] },
    sitemap: siteUrl("/sitemap.xml"),
  };
}
