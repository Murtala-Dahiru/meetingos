"use client";

import { api } from "@/lib/communicate/client";

/** Notifications of this device, through the browser's own push service. */

export type PushState = "on" | "off" | "unsupported" | "blocked" | "unavailable";

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function publicKey(): Promise<string | null> {
  const result = await api<{ publicKey: string | null }>("push");
  return result.ok ? result.data.publicKey : null;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return "unsupported";
  if (!(await publicKey())) return "unavailable";
  if (Notification.permission === "denied") return "blocked";
  const registration = await navigator.serviceWorker.getRegistration("/chat-sw.js");
  return (await registration?.pushManager.getSubscription()) ? "on" : "off";
}

const keyBytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=")), (char) => char.charCodeAt(0));

export async function enablePush(): Promise<PushState> {
  const key = await publicKey();
  if (!key) return "unavailable";
  if ((await Notification.requestPermission()) !== "granted") return Notification.permission === "denied" ? "blocked" : "off";
  try {
    await navigator.serviceWorker.register("/chat-sw.js");
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    const { endpoint, keys } = subscription.toJSON();
    const saved = await api("push", { body: { endpoint, keys } });
    if (saved.ok) return "on";
    await subscription.unsubscribe();
  } catch (error) {
    console.error("[communicate] push", error);
  }
  return "off";
}

export async function disablePush(): Promise<PushState> {
  const registration = await navigator.serviceWorker.getRegistration("/chat-sw.js");
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return "off";
  await api("push", { method: "DELETE", body: { endpoint: subscription.endpoint } });
  await subscription.unsubscribe();
  return "off";
}
