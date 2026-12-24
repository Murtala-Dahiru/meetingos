/** Per-worker setup. The database itself is provisioned in global-setup.ts. */
process.env.APP_ENCRYPTION_KEY ??= "dGVzdC1vbmx5LWVuY3J5cHRpb24ta2V5LTMyLWJ5dGVzLWR1bW15IQ==";
// The same on every computer: a test must not depend on what somebody has in .env.
process.env.APP_URL = "http://localhost:3000";
