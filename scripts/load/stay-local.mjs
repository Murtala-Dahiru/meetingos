/**
 * Loaded into the app during load tests (NODE_OPTIONS=--import=...): news for
 * open browsers is answered here instead of going to the hosted Realtime
 * service, which other people use. Takes 20 ms, about what it takes nearby.
 */
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const address = typeof input === "string" ? input : (input.href ?? input.url);
  if (!address.includes("/realtime/v1/")) return real(input, init);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return new Response("{}", { status: 202 });
};
