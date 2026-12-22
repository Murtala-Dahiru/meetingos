/**
 * Probe the z-ai SDK's actual behavior for Phase 6:
 *  1. Non-streaming completion works (baseline sanity).
 *  2. What `stream: true` returns (Response? AsyncIterable? plain text?).
 *  3. Whether system role is honored (we use it for RAG instructions).
 */
import ZAI from "z-ai-web-dev-sdk";

async function main() {
  const zai = await ZAI.create();

  // 1. Baseline non-streaming
  try {
    const t0 = Date.now();
    const r = await zai.chat.completions.create({
      messages: [
        { role: "system", content: "Reply with exactly: BASELINE-OK" },
        { role: "user", content: "ping" },
      ],
      thinking: { type: "disabled" },
    });
    console.log("[1] non-stream OK", JSON.stringify(r).slice(0, 220), `${Date.now() - t0}ms`);
  } catch (e) {
    console.log("[1] non-stream FAILED:", (e as Error).message);
  }

  // 2. Streaming — inspect the returned object's shape
  try {
    const r = await zai.chat.completions.create({
      messages: [
        { role: "system", content: "Count slowly from 1 to 5, one number per word." },
        { role: "user", content: "go" },
      ],
      stream: true,
      thinking: { type: "disabled" },
    });
    console.log("[2] stream returned type:", r?.constructor?.name, "| has body:", !!(r as any)?.body, "| is async iterable:", !!(r as any)?.[Symbol.asyncIterator]);
    if (r?.body) {
      // Likely a fetch Response — read a bit of the raw stream
      const reader = (r.body as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let raw = "";
      const t0 = Date.now();
      while (Date.now() - t0 < 15_000) {
        const { done, value } = await reader.read();
        if (done) break;
        raw += dec.decode(value, { stream: true });
        if (raw.length > 900) break;
      }
      reader.cancel().catch(() => {});
      console.log("[2] raw stream head:", JSON.stringify(raw.slice(0, 700)));
    } else if (r?.[Symbol.asyncIterator]) {
      let out = "";
      for await (const chunk of r as AsyncIterable<any>) {
        out += typeof chunk === "string" ? chunk : JSON.stringify(chunk);
        if (out.length > 400) break;
      }
      console.log("[2] iterated head:", out.slice(0, 400));
    } else {
      console.log("[2] unknown shape:", JSON.stringify(r).slice(0, 400));
    }
  } catch (e) {
    console.log("[2] stream FAILED:", (e as Error).message);
  }
}

main().catch((e) => {
  console.error("probe crashed:", e);
  process.exit(1);
});
