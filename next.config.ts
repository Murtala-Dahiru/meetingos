import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Lets a second local dev server run from the same folder (separate cache/lock).
  distDir: process.env.NEXT_DIST_DIR || ".next",
};

export default nextConfig;
