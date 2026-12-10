self.addEventListener("push", event => {
    let data = {};
    if (event.data) {
        try {
            data = event.data.json();
        } catch (error) {
            console.error("A push notification had invalid JSON data.", error);
        }
    }

    const title = typeof data.title === "string" && data.title
        ? data.title
        : "A new post is available";
    const options = {
        body: typeof data.body === "string" ? data.body : "A new post has been published on UNO Group Project.",
        data: { url: typeof data.url === "string" ? data.url : "/#posts" },
        icon: "/favicon.ico",
        badge: "/favicon.ico"
    };

    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", event => {
    event.notification.close();
    const requestedUrl = event.notification.data?.url || "/#posts";
    const url = new URL(requestedUrl, self.location.origin);
    const destination = url.origin === self.location.origin
        ? url.href
        : `${self.location.origin}/#posts`;

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(clientList => {
            const existingClient = clientList.find(client => client.url.startsWith(self.location.origin));
            if (existingClient) {
                return existingClient.focus().then(() => existingClient.navigate(destination));
            }
            return self.clients.openWindow(destination);
        })
    );
});
