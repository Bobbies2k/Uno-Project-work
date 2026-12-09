const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

async function main() {
    const email = process.argv[2]?.trim();
    const action = process.argv[3] || "grant";

    if (!email || !["grant", "revoke"].includes(action)) {
        throw new Error("Usage: npm run set-admin -- <verified-email> <grant|revoke>");
    }

    const app = initializeApp({ credential: applicationDefault() });
    const auth = getAuth(app);
    const user = await auth.getUserByEmail(email);

    if (action === "grant" && !user.emailVerified) {
        throw new Error("Verify this account's email before granting admin access.");
    }

    const claims = { ...(user.customClaims || {}) };
    if (action === "grant") {
        claims.admin = true;
    } else {
        delete claims.admin;
    }

    await auth.setCustomUserClaims(user.uid, claims);
    console.log(`Admin access ${action === "grant" ? "granted to" : "revoked for"} ${user.email}.`);
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
