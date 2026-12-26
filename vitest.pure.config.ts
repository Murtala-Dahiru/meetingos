import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

/**
 * The suites that need no database, without provisioning one: seconds instead
 * of minutes. `npm test` still runs everything. The address below points
 * nowhere, so a suite that does need a database fails instead of finding one.
 */
process.env.DATABASE_URL = "postgresql://none:none@127.0.0.1:1/none";
process.env.DIRECT_URL = process.env.DATABASE_URL;

const config = mergeConfig(base, defineConfig({}));
config.test = {
  ...config.test,
  globalSetup: [],
  include: ["availability-engine", "calendar-hours", "calendar-layout", "calendar-providers", "calendar-recurrence", "calendar-tz", "communicate-call-people", "communicate-client", "communicate-pure", "communicate-store", "file-storage", "meetings-pure", "meetings-stage", "scheduling-rules", "sanitize", "settings-pure", "public-auth", "display-clock", "operations", "ai-provider", "service-check"].map(
    (name) => `tests/unit/${name}.test.ts`,
  ),
};
export default config;
