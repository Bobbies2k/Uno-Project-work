# UNO Group Project setup

The site uses Firebase Authentication and Cloud Firestore for accounts and posts. Vercel Functions and Vercel Blob handle browser push notifications and post attachments. The intended hosting is Vercel Hobby; do not upgrade plans or enable paid usage. Free quotas can pause storage or functions when exhausted.

The Firebase web configuration is public client configuration. Keep the Firebase Admin service-account key and the Web Push private key secret. Never put either key in the website or commit it to Git.

## Firebase

The existing Firebase project is `uno-group-work`.

1. In **Authentication → Sign-in method**, enable **Email/Password**.
2. In **Authentication → Settings → Authorized domains**, make sure `unoprojectwork-seven.vercel.app` and any other site domain are listed.
3. In **Firestore → Rules**, publish the contents of `firestore.rules`. This preserves public post reads, admin-only post writes, and user-owned push-subscription records.
4. Keep `firebase-config.js` filled with the project's Web app values. `webPushPublicKey` is filled after the Vercel push key is generated.

Rules can be deployed from this directory using the Firebase CLI:

```powershell
firebase use uno-group-work
firebase deploy --only firestore:rules
```

## Vercel Blob media storage

1. In Vercel, open the project serving `unoprojectwork-seven.vercel.app`.
2. Open **Storage**, create a **public Blob** store, and connect it to this project.
3. Verify that `BLOB_READ_WRITE_TOKEN` is configured for the Vercel project and the environments being deployed.
4. Redeploy after connecting storage or changing environment variables.

Admins can attach up to five files per post, with a maximum size of 25 MB per file. Supported formats include common images, videos, audio files, PDF, text, RTF, and Microsoft Office documents. Attachments are public, like the posts. Remove files from a post when deleting it to release storage.

## Browser push notifications

The site sends notifications to signed-in users who enable **post notifications** and allow them in their browser. Permission is required by the browser. Push works on HTTPS domains such as the Vercel site.

1. Generate a Web Push VAPID key pair with `web-push` (the package is included in this project). Only the public key belongs in `firebase-config.js` as `webPushPublicKey`.
2. In Vercel **Project → Settings → Environment Variables**, set:
   - `VAPID_PUBLIC_KEY` to the same public key as `firebase-config.js`.
   - `VAPID_PRIVATE_KEY` to the private key. Keep it secret.
   - `VAPID_SUBJECT` to a contact URI such as `mailto:site-owner@example.com`.
3. Redeploy the Vercel project after setting the variables.
4. Signed-in users can enable notifications from the account section. Existing posts do not send notifications; alerts are sent when a new post is published.

VAPID keys can be generated locally with:

```powershell
node --input-type=module -e "import { generateVAPIDKeys } from 'web-push'; console.log(generateVAPIDKeys())"
```

Do not paste the private key into chat, source files, or a public repository. Store it only as a Vercel environment variable.

## Grant admin access

Anyone can register, but a new account is not an admin. Create an account on the site and verify its email first. Then, on a trusted computer:

1. Create a Firebase service-account key for the same project and save it outside this repository. Do not share or commit the key.
2. In PowerShell, set the path to that key and run the admin tool:

   ```powershell
   $env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\secure\firebase-service-account.json'
   npm.cmd --prefix tools/admin install
   npm.cmd --prefix tools/admin run set-admin -- verified-admin@example.com grant
   ```

3. Sign out and sign back in on the website so Firebase refreshes the account's admin claim.

To revoke admin access, use `revoke` instead of `grant`. The tool preserves other custom claims. Only verified accounts can be granted admin access.

## Permissions and limits

Anyone can read posts. Only users with the trusted Firebase custom claim `admin: true` can publish or remove posts and upload or delete attachments. Signed-in users can manage their own notification subscription. Other Firestore collections deny access by default.

Vercel Hobby includes limited monthly function and Blob usage. No paid plan or overage is intended; if free quotas are reached, uploads or notifications can stop until usage resets or the owner chooses a different plan.
