/* Shows push messages while MeetingOS is closed or in the background. It stores nothing and answers no requests. */

self.addEventListener("push", (event) => {
  let news = {};
  try {
    news = event.data ? event.data.json() : {};
  } catch {
    return;
  }
  const { title = "MeetingOS", href = "/communicate", tag, kind } = news;
  event.waitUntil(
    self.registration.showNotification(title, {
      body: kind === "call" ? "Open MeetingOS to answer" : "Open MeetingOS to read it",
      tag,
      renotify: Boolean(tag),
      requireInteraction: kind === "call",
      data: { href },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.href ?? "/communicate", self.location.origin);
  // Only pages of this site.
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
      const open = windows.find((client) => new URL(client.url).origin === target.origin);
      if (!open) return self.clients.openWindow(target.href);
      await open.focus();
      return "navigate" in open ? open.navigate(target.href).catch(() => self.clients.openWindow(target.href)) : undefined;
    }),
  );
});
