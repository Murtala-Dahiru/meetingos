/**
 * Persistent guest client — keeps the guest Chrome (CDP :9223) connected to
 * the meeting and performs interactions on demand:
 *   node scripts/e2e-guest-keep.mjs <meetingId> <action>
 * Actions: status | chat <text> | hand | react | share | unshare | leave
 */
const CDP_HTTP = "http://localhost:9224";

async function main() {
  const meetingId = process.argv[2];
  const action = process.argv[3] ?? "status";
  const text = process.argv.slice(4).join(" ");

  const targets = await (await fetch(`${CDP_HTTP}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("no page target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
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
  const evaluate = (expression) =>
    send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
      .then((r) => r.result?.result?.value);

  const status = () =>
    evaluate(`(() => ({
      path: location.pathname,
      toolbar: Boolean(document.querySelector('[role=toolbar]')),
      tiles: document.querySelectorAll('[data-participant]').length,
      tileNames: [...document.querySelectorAll('[data-participant]')].map(t => t.textContent.slice(0, 40)),
      timer: [...document.querySelectorAll('span')].some(s => /\\d{2}:\\d{2}/.test(s.textContent)),
    }))()`);

  if (action === "status") {
    console.log("STATUS:", JSON.stringify(await status()));
  } else if (action === "join") {
    await send("Page.enable");
    await send("Page.navigate", { url: `http://localhost:81/meetings/join/${meetingId}` });
    await new Promise((r) => setTimeout(r, 6000));
    await evaluate(`(() => {
      const input = document.querySelector('#display-name');
      if (input) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(input, 'Guest Tester');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    })()`);
    await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Join now'))?.click(); true`);
    await new Promise((r) => setTimeout(r, 9000));
    console.log("JOIN:", JSON.stringify(await status()));
  } else if (action === "chat") {
    await evaluate(`(() => {
      const chatBtn = [...document.querySelectorAll('[role=toolbar] button')].find(b => b.getAttribute('aria-label') === 'Chat');
      chatBtn?.click(); return true;
    })()`);
    await new Promise((r) => setTimeout(r, 1200));
    const result = await evaluate(`(() => {
      const input = document.querySelector('input[aria-label="Message"]');
      if (!input) return 'no-input';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(text || "Hello again!")});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return 'sent';
    })()`);
    console.log("CHAT:", result);
  } else if (action === "hand") {
    const result = await evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role=toolbar] button')].find(b => /Raise hand|Lower hand/.test(b.getAttribute('aria-label') || ''));
      btn?.click(); return btn?.getAttribute('aria-label');
    })()`);
    console.log("HAND:", result);
  } else if (action === "react") {
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role=toolbar] button')].find(b => b.getAttribute('aria-label') === 'Send a reaction');
      btn?.click(); return true;
    })()`);
    await new Promise((r) => setTimeout(r, 1000));
    const result = await evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role=menuitem], button')].find(b => b.getAttribute('aria-label') === 'React with 👍' || b.textContent.trim() === '👍');
      btn?.click(); return Boolean(btn);
    })()`);
    console.log("REACT:", result);
  } else if (action === "share") {
    const result = await evaluate(`(() => {
      const btn = [...document.querySelectorAll('[role=toolbar] button')].find(b => /Share screen|Stop sharing/.test(b.getAttribute('aria-label') || ''));
      btn?.click(); return btn?.getAttribute('aria-label');
    })()`);
    console.log("SHARE (click):", result);
  } else if (action === "leave") {
    const result = await evaluate(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => /Leave meeting/.test(b.getAttribute('aria-label') || ''));
      btn?.click(); return Boolean(btn);
    })()`);
    console.log("LEAVE (click):", result);
  }

  ws.close();
}

main().catch((error) => {
  console.error("GUEST CLIENT ERROR:", error.message);
  process.exit(1);
});
