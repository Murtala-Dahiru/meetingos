import type { MetadataRoute } from "next";
import { routes } from "@/lib/routes";
import { siteUrl } from "@/lib/site";

/** The pages meant to be found. Booking pages are left to their hosts to share. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [routes.home, routes.signUp, routes.signIn, routes.support, routes.privacy, routes.terms, routes.cookies].map((path) => ({ url: siteUrl(path) }));
}
