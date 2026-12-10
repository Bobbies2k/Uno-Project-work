import { firebaseConfig } from "../firebase-config.js";

const pushSubscriptionsUrl = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/pushSubscriptions`;

function getStringField(fields, name) {
    const value = fields?.[name]?.stringValue;
    return typeof value === "string" ? value : "";
}

export async function listPushSubscriptions(idToken) {
    const subscriptions = [];
    let pageToken = "";

    do {
        const url = new URL(pushSubscriptionsUrl);
        url.searchParams.set("pageSize", "1000");
        if (pageToken) {
            url.searchParams.set("pageToken", pageToken);
        }

        const response = await fetch(url, {
            headers: { "Authorization": `Bearer ${idToken}` }
        });
        if (!response.ok) {
            throw new Error(`Firestore could not list push subscriptions (${response.status}).`);
        }

        const result = await response.json();
        for (const document of result.documents || []) {
            const fields = document.fields || {};
            const endpoint = getStringField(fields, "endpoint");
            const p256dh = getStringField(fields, "p256dh");
            const auth = getStringField(fields, "auth");
            if (!endpoint || !p256dh || !auth) {
                console.error("A push subscription document was incomplete and has been skipped.", document.name);
                continue;
            }

            subscriptions.push({
                id: document.name.split("/").pop(),
                subscription: {
                    endpoint,
                    keys: { p256dh, auth }
                }
            });
        }
        pageToken = result.nextPageToken || "";
    } while (pageToken);

    return subscriptions;
}

export async function deletePushSubscription(idToken, subscriptionId) {
    const url = `${pushSubscriptionsUrl}/${encodeURIComponent(subscriptionId)}`;
    const response = await fetch(url, {
        method: "DELETE",
        headers: { "Authorization": `Bearer ${idToken}` }
    });
    if (!response.ok && response.status !== 404) {
        throw new Error(`Firestore could not remove a stale push subscription (${response.status}).`);
    }
}
