/**
 * E2E guest client — drives the isolated guest Chrome (CDP :9223) through
 * the real join flow: open join link → pre-join (fake camera preview) →
 * join → verify live room + remote participant.
 *
 * Uses raw CDP over WebSocket (no extra deps).
 */
const CDP_HTTP = "http://localhost:9224";

async function getWsUrl() {
  const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("no page target");
  return page.webSocketDebuggerUrl;
}

async function main() {
  const { execSync } = await import("node:child_process");
  // tiny ws client via node's global WebSocket (node 22+)
  const ws = new WebSocket(await getWsUrl());
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const msgId = ++id;
      pending.set(msgId, resolve);
      ws.send(JSON.stringify({ id: msgId, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    return result.result?.result?.value;
  };
  const navigate = async (url) => {
    await send("Page.enable");
    await send("Page.navigate", { url });
    await new Promise((r) => setTimeout(r, 6000));
  };

  const meetingId = process.argv[2];
  const base = "http://localhost:81";

  // 1. Open the join link as a guest (no session cookie in this profile).
  await navigate(`${base}/meetings/join/${meetingId}`);
  const prejoin = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Join now'));
    return {
      path: location.pathname,
      hasJoin: Boolean(btn),
      hasVideo: Boolean(document.querySelector('video')),
      hasNameField: Boolean(document.querySelector('#display-name')),
      title: document.querySelector('h1')?.textContent || '',
    };
  })()`);
  console.log("GUEST PREJOIN:", JSON.stringify(prejoin));

  // 2. Enter a display name (guest identity).
  await evaluate(`(() => {
    const input = document.querySelector('#display-name');
    if (input) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'Guest Tester');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  })()`);

  // 3. Join.
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Join now'))?.click(); true`);
  await new Promise((r) => setTimeout(r, 9000));

  const live = await evaluate(`(() => ({
    path: location.pathname,
    toolbar: Boolean(document.querySelector('[role=toolbar]')),
    videoTiles: document.querySelectorAll('[data-participant]').length,
    tileIds: [...document.querySelectorAll('[data-participant]')].map(t => t.getAttribute('data-participant')),
    bodyHasWaitingRoom: document.body.textContent.includes('waiting room'),
    bodyHasDenied: document.body.textContent.includes(\"couldn't\"),
    timer: [...document.querySelectorAll('span')].some(s => /\\d{2}:\\d{2}/.test(s.textContent)),
  }))()`);
  console.log("GUEST LIVE:", JSON.stringify(live));

  // 4. Send a chat message.
  await evaluate(`(() => {
    const chatBtn = [...document.querySelectorAll('[role=toolbar] button')].find(b => b.getAttribute('aria-label') === 'Chat');
    chatBtn?.click(); return true;
  })()`);
  await new Promise((r) => setTimeout(r, 1200));
  const chatSent = await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="Message"]');
    if (!input) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'Hello from the guest client!');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const form = input.closest('form');
    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    return 'sent';
  })()`);
  console.log("GUEST CHAT:", chatSent);
  await new Promise((r) => setTimeout(r, 2500));

  // 5. Raise hand + reaction.
  await evaluate(`[...document.querySelectorAll('[role=toolbar] button')].find(b => b.getAttribute('aria-label')?.includes('Raise hand'))?.click(); true`);
  await new Promise((r) => setTimeout(r, 800));
  await evaluate(`[...document.querySelectorAll('[role=toolbar] button')].find(b => b.getAttribute('aria-label') === 'Send a reaction')?.click(); true`);
  await new Promise((r) => setTimeout(r, 800));
  const reacted = await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'React with 👍');
    btn?.click(); return Boolean(btn);
  })()`);
  console.log("GUEST REACTION:", reacted);

  await new Promise((r) => setTimeout(r, 2000));
  const final = await evaluate(`(() => ({
    toolbar: Boolean(document.querySelector('[role=toolbar]')),
    tiles: document.querySelectorAll('[data-participant]').length,
    chatVisible: document.body.textContent.includes('Hello from the guest client!'),
    handIndicator: document.body.textContent.includes('Hand raised'),
  }))()`);
  console.log("GUEST FINAL:", JSON.stringify(final));

  ws.close();
}

main().catch((error) => {
  console.error("GUEST CLIENT ERROR:", error.message);
  process.exit(1);
});
