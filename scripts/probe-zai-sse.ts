/**
 * Probe 2: confirm the SSE frame shape from a streaming completion.
 * Expect OpenAI-style chunks: {"choices":[{"delta":{"content":"..."}}]}
 */
import ZAI from "z-ai-web-dev-sdk";

async function main() {
  const zai = await ZAI.create();
  const stream = (await zai.chat.completions.create({
    messages: [
      { role: "system", content: "Count from 1 to 5 separated by spaces." },
      { role: "user", content: "go" },
    ],
    stream: true,
    thinking: { type: "disabled" },
  })) as ReadableStream<Uint8Array>;

  const reader = stream.getReader();
  const dec = new TextDecoder();
  let raw = "";
  const t0 = Date.now();
  while (Date.now() - t0 < 20_000) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += dec.decode(value, { stream: true });
  }

  // Parse SSE frames
  const frames = raw.split("\n").filter((l) => l.startsWith("data:"));
  console.log("total frames:", frames.length);
  let text = "";
  let doneMarker = false;
  for (const f of frames) {
    const payload = f.slice(5).trim();
    if (payload === "[DONE]") { doneMarker = true; continue; }
    try {
      const j = JSON.parse(payload);
      const delta = j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? "";
      text += delta;
    } catch {
      console.log("unparseable frame:", payload.slice(0, 120));
    }
  }
  console.log("assembled text:", JSON.stringify(text));
  console.log("saw [DONE]:", doneMarker);
  console.log("first frame raw:", frames[0]?.slice(0, 200));
}

main().catch((e) => { console.error("crashed:", e); process.exit(1); });
