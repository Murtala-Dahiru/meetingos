/** Public address of this installation, for canonical links and the sitemap. */
export function siteUrl(path: string): string {
  return new URL(path, process.env.APP_URL || "http://localhost:3000").toString();
}
