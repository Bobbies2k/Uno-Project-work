import { del } from "@vercel/blob";
import { ApiError, getBearerToken, respondWithApiError, verifyFirebaseIdToken } from "../server/auth.js";

function isProjectBlobUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com");
    } catch (error) {
        return false;
    }
}

export default async function handler(request, response) {
    if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        return response.status(405).json({ error: "Use POST to remove attachments." });
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
        return response.status(503).json({ error: "Vercel Blob is not configured for this project yet." });
    }

    try {
        const idToken = getBearerToken(request);
        await verifyFirebaseIdToken(idToken, { requireAdmin: true });
        const urls = request.body?.urls;
        if (!Array.isArray(urls) || urls.length > 5 || urls.some(url => !isProjectBlobUrl(url))) {
            throw new ApiError(400, "The attachment list is invalid.");
        }

        await Promise.all(urls.map(url => del(url)));
        return response.status(200).json({ deleted: urls.length });
    } catch (error) {
        return respondWithApiError(response, error, "Post attachments could not be removed.");
    }
}
