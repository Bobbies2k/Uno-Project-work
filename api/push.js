import { sendNotification, setVapidDetails } from "web-push";
import { firebaseConfig } from "../firebase-config.js";
import { getBearerToken, respondWithApiError, verifyFirebaseIdToken } from "../server/auth.js";
import { deletePushSubscription, listPushSubscriptions } from "../server/firestore.js";

const notificationUrl = "https://unoprojectwork-seven.vercel.app/#posts";

export default async function handler(request, response) {
    if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        return response.status(405).json({ error: "Use POST for push notifications." });
    }

    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_SUBJECT) {
        return response.status(503).json({ error: "Web Push is not configured for this Vercel project yet." });
    }
    if (process.env.VAPID_PUBLIC_KEY !== firebaseConfig.webPushPublicKey) {
        return response.status(503).json({ error: "The public and private Web Push keys do not match." });
    }

    try {
        const idToken = getBearerToken(request);
        await verifyFirebaseIdToken(idToken, { requireAdmin: true });

        const title = typeof request.body?.title === "string" && request.body.title.trim()
            ? request.body.title.trim().slice(0, 100)
            : "A new post is available";
        const subscriptions = await listPushSubscriptions(idToken);
        if (subscriptions.length === 0) {
            return response.status(200).json({ sent: 0, failed: 0 });
        }

        setVapidDetails(
            process.env.VAPID_SUBJECT,
            process.env.VAPID_PUBLIC_KEY,
            process.env.VAPID_PRIVATE_KEY
        );

        let sent = 0;
        let failed = 0;
        for (let offset = 0; offset < subscriptions.length; offset += 25) {
            const batch = subscriptions.slice(offset, offset + 25);
            const results = await Promise.allSettled(batch.map(async item => {
                try {
                    await sendNotification(item.subscription, JSON.stringify({
                        title: `New post: ${title}`,
                        body: "A new post has been published on UNO Group Project.",
                        url: notificationUrl
                    }), { TTL: 3600 });
                    sent += 1;
                } catch (error) {
                    if (error.statusCode === 404 || error.statusCode === 410) {
                        await deletePushSubscription(idToken, item.id);
                        return;
                    }
                    throw error;
                }
            }));

            for (const result of results) {
                if (result.status === "rejected") {
                    failed += 1;
                    console.error("A post notification could not be delivered.", result.reason);
                }
            }
        }

        if (failed > 0) {
            return response.status(502).json({ error: "Some post notifications could not be delivered.", sent, failed });
        }
        return response.status(200).json({ sent, failed });
    } catch (error) {
        return respondWithApiError(response, error, "Post notifications could not be sent.");
    }
}
