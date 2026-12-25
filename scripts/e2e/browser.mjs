/** Drives Chrome or Edge over its debugging protocol, one separate profile per person. No packages needed. */
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openBrowser({ exe, profile, port, args = [] }) {
  const child = spawn(exe, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--mute-audio", ...args, "about:blank"], { stdio: "ignore" });
  // Its helper processes too: they would keep running, and use memory.
  const kill = () => process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" }) : child.kill();
  process.on("exit", kill);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));
  let version;
  for (let i = 0; i < 120 && !version; i++) {
    version = await fetch(`http://127.0.0.1:${port}/json/version`).then((answer) => answer.json(), () => null);
    if (!version) await wait(500);
  }
  if (!version) throw new Error("The browser didn't start.");
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)));
  let last = 0;
  const open = new Map();
  const listeners = new Set();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const pending = open.get(message.id);
      open.delete(message.id);
      if (message.error) pending?.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending?.resolve(message.result);
    } else for (const listener of listeners) listener(message);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++last;
      open.set(id, { resolve, reject, method });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  /** `media`: "granted", "denied", or "none" for a computer without devices (simulated). */
  async function person(name, { origin, media = "granted", width = 1280, height = 800, mobile = false, userAgent } = {}) {
    const { browserContextId } = await send("Target.createBrowserContext");
    const contextWide = (permission, setting) => send("Browser.setPermission", { permission: { name: permission }, setting, origin, browserContextId });
    await contextWide("camera", media === "denied" ? "denied" : "granted");
    await contextWide("microphone", media === "denied" ? "denied" : "granted");
    // To see what a copy button really copied.
    await contextWide("clipboard-read", "granted").catch(() => undefined);
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const errors = [];
    listeners.add((message) => {
      if (message.sessionId !== sessionId) return;
      if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    });
    await Promise.all([call("Page.enable"), call("Runtime.enable"), call("Network.enable")]);
    const size = (w, h, phone = false) => call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: phone }).then(() => call("Emulation.setTouchEmulationEnabled", { enabled: phone }));
    await size(width, height, mobile);
    if (userAgent) await call("Emulation.setUserAgentOverride", { userAgent });
    await call("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__pcs=[];{const P=window.RTCPeerConnection;window.RTCPeerConnection=class extends P{constructor(...a){super(...a);window.__pcs.push(this)}}}
      ${media === "none" ? "navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('No device','NotFoundError'));" : ""}`,
    });
    const run = async (expression) => {
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (exceptionDetails) throw new Error(`${name}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
      return result.value;
    };
    const text = () => run("document.body?.innerText ?? ''");
    /** Waits until the page says so. The error shows what it said instead. */
    const until = async (what, check, seconds = 60) => {
      const end = Date.now() + seconds * 1000;
      for (;;) {
        if (await run(check).catch(() => false)) return;
        if (Date.now() > end) throw new Error(`${name}: waited ${seconds} s for ${what}. On screen: ${(await text().catch(() => "?")).replace(/\s+/g, " ").slice(0, 400)}`);
        await wait(300);
      }
    };
    // The exact label first: "Send" is not "Send a file".
    const find = (label) => `(()=>{const all=[...document.querySelectorAll('button,a,[role=menuitem],[role=radio],[role=switch],[role=option]')].filter((e)=>e.getClientRects().length&&!e.disabled&&Object.keys(e).some((key)=>key.startsWith("__reactProps"))).map((e)=>[(e.getAttribute('aria-label')??e.textContent).trim().replace(/\\s+/g,' '),e]);return (all.find(([label])=>label===${JSON.stringify(label)})??all.find(([label])=>label.startsWith(${JSON.stringify(label)})))?.[1]})()`;
    const press = async (label, seconds = 60) => {
      await until(`the button “${label}”`, `!!(${find(label)})`, seconds);
      const { x, y, covered } = await run(`(()=>{const e=${find(label)};e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const top=document.elementFromPoint(x,y);return{x,y,covered:top&&(e.contains(top)||top.contains(e))?null:(top?.outerHTML.slice(0,160)??'outside the screen')}})()`);
      if (covered) throw new Error(`${name}: “${label}” is covered by ${covered}`);
      await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    };
    const type = async (selector, value) => {
      await until(`the field ${selector}`, `Object.keys(document.querySelector(${JSON.stringify(selector)})??{}).some((key)=>key.startsWith("__reactProps"))`);
      await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select?.()})()`);
      await call("Input.insertText", { text: value });
    };
    const key = async (code) => {
      await call("Input.dispatchKeyEvent", { type: "keyDown", key: code, code, windowsVirtualKeyCode: { Enter: 13, Escape: 27 }[code], text: code === "Enter" ? "\r" : undefined });
      await call("Input.dispatchKeyEvent", { type: "keyUp", key: code, code });
    };
    return {
      name, call, run, text, until, press, type, key, size, errors,
      has: (label) => run(`!!(${find(label)})`),
      go: (url) => call("Page.navigate", { url }),
      reload: () => call("Page.reload"),
      says: (words, seconds) => until(`“${words}”`, `document.body.innerText.toLowerCase().includes(${JSON.stringify(words.toLowerCase())})`, seconds),
      offline: (offline) => call("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
      /** What really arrives from the others, from the connection's own counters. */
      media: () => run(`(async()=>{let audio=0,energy=0,video=0,sent=0;for(const p of window.__pcs){if(p.connectionState==='closed')continue;for(const s of (await p.getStats()).values()){if(s.type==='inbound-rtp'&&s.kind==='audio'){audio+=s.bytesReceived;energy+=s.totalAudioEnergy??0}if(s.type==='inbound-rtp'&&s.kind==='video')video+=s.framesDecoded??0;if(s.type==='outbound-rtp')sent+=s.bytesSent}}return{audio,energy,video,sent}})()`),
      shot: async (file) => writeFileSync(file, Buffer.from((await call("Page.captureScreenshot", { format: "png" })).data, "base64")),
      close: () => send("Target.disposeBrowserContext", { browserContextId }),
    };
  }
  return { version: version.Browser, person, close: async () => { await Promise.race([send("Browser.close").catch(() => undefined), wait(5000)]); kill(); } };
}
