import { readdirSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { correctHostedSettings } from "./src/lib/hosted-settings";

// Pages made ahead carry the address of the site.
correctHostedSettings(process.env);

/** Checked against the database by lib/server/schema-check.ts. */
const latestMigration = readdirSync(path.join(process.cwd(), "prisma", "migrations")).filter((name) => /^\d{14}_/.test(name)).sort().at(-1) ?? "";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets a second local dev server run from the same folder (separate cache/lock).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  env: { LATEST_MIGRATION: latestMigration },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        // Links with a token in them (invitations, bookings) never reach other sites.
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()" },
        // Browsers ignore this one over plain http, so local work isn't affected.
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ],
    },
    // The Content-Security-Policy of pages is made in src/proxy.ts. Files served
    // by /api set a stricter one themselves.
  ],
};

export default nextConfig;
