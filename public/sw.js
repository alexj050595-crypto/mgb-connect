/* MGB Connect Web Push service worker */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { title: "MGB Connect", body: event.data ? event.data.text() : "" };
  }
  const title = payload.title || "MGB Connect";
  const options = {
    body: payload.body || "",
    icon: payload.icon || "/mgb-logo.png",
    badge: payload.badge || "/mgb-logo.png",
    image: payload.image || undefined,
    tag: payload.tag || "mgb-connect",
    renotify: Boolean(payload.renotify),
    requireInteraction: Boolean(payload.requireInteraction),
    data: payload.data || { url: "/" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (new URL(client.url).origin === self.location.origin) {
          if ("navigate" in client) client.navigate(target.href);
          return client.focus();
        }
      }
      return clients.openWindow(target.href);
    })
  );
});
