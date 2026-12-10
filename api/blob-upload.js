import { handleUpload } from "@vercel/blob/client";
import { ApiError, respondWithApiError, verifyFirebaseIdToken } from "../server/auth.js";

const MAX_MEDIA_FILE_SIZE = 25 * 1024 * 1024;
const allowedContentTypes = [
    "image/jpeg",
    "image/png",
    "image/gif",
    "image/webp",
    "image/bmp",
    "image/heic",
    "image/heif",
    "video/mp4",
    "video/webm",
    "video/quicktime",
    "video/mpeg",
    "audio/mpeg",
    "audio/mp4",
    "audio/wav",
    "audio/x-wav",
    "audio/ogg",
    "audio/webm",
    "audio/aac",
    "application/pdf",
    "text/plain",
    "application/rtf",
    "text/rtf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
];

export default async function handler(request, response) {
    if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        return response.status(405).json({ error: "Use POST to upload an attachment." });
    }
    if (!process.env.BLOB_READ_WRITE_TOKEN) {
        return response.status(503).json({ error: "Vercel Blob is not configured for this project yet." });
    }

    try {
        const result = await handleUpload({
            body: request.body,
            request,
            onBeforeGenerateToken: async (pathname, clientPayload) => {
                if (typeof clientPayload !== "string" || clientPayload.length > 8192) {
                    throw new ApiError(400, "A valid Firebase sign-in token is required.");
                }
                let payload;
                try {
                    payload = JSON.parse(clientPayload);
                } catch {
                    throw new ApiError(400, "The attachment upload authorization is invalid.");
                }
                await verifyFirebaseIdToken(payload.idToken, { requireAdmin: true });
                if (typeof pathname !== "string" || !pathname.startsWith("post-media/") || pathname.includes("..")) {
                    throw new ApiError(400, "The attachment path is invalid.");
                }
                return {
                    allowedContentTypes,
                    maximumSizeInBytes: MAX_MEDIA_FILE_SIZE,
                    addRandomSuffix: true
                };
            }
        });
        return response.status(200).json(result);
    } catch (error) {
        return respondWithApiError(response, error, "The attachment upload could not be authorized.");
    }
}
