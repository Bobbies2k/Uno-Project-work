import { createRemoteJWKSet, jwtVerify } from "jose";
import { firebaseConfig } from "../firebase-config.js";

const firebaseSigningKeys = createRemoteJWKSet(
    new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

export class ApiError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}

export function getBearerToken(request) {
    const authorization = request.headers.authorization;
    const match = typeof authorization === "string" && authorization.match(/^Bearer (.+)$/i);
    if (!match) {
        throw new ApiError(401, "Sign in before using this feature.");
    }
    return match[1];
}

export async function verifyFirebaseIdToken(idToken, { requireAdmin = false } = {}) {
    if (typeof idToken !== "string" || idToken.length > 8192) {
        throw new ApiError(401, "A valid Firebase sign-in token is required.");
    }

    let payload;
    try {
        ({ payload } = await jwtVerify(idToken, firebaseSigningKeys, {
            issuer: `https://securetoken.google.com/${firebaseConfig.projectId}`,
            audience: firebaseConfig.projectId
        }));
    } catch (error) {
        const code = error && typeof error.code === "string" ? error.code : "";
        if (code.startsWith("ERR_JWT") || code.startsWith("ERR_JWS")
            || code === "ERR_JWKS_NO_MATCHING_KEY") {
            throw new ApiError(401, "Your sign-in session has expired. Sign in again.");
        }
        throw error;
    }

    if (typeof payload.sub !== "string" || !payload.sub) {
        throw new ApiError(401, "The Firebase sign-in token has no user identity.");
    }
    if (requireAdmin && payload.admin !== true) {
        throw new ApiError(403, "Only admins can use this feature.");
    }
    return payload;
}

export function respondWithApiError(response, error, fallbackMessage) {
    const statusCode = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (statusCode >= 500) {
        console.error(fallbackMessage, error);
    }
    response.status(statusCode).json({
        error: statusCode >= 500 ? fallbackMessage : error.message
    });
}
