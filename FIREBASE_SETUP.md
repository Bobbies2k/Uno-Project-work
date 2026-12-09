# Firebase setup

The site uses Firebase Authentication for accounts and Cloud Firestore for public posts. The web app configuration is public client configuration; Firestore security rules protect writes. Never put a Firebase Admin service-account key in the website or commit it to Git.

## Connect the Firebase project

1. Create a Firebase project and register a Web app in the Firebase console.
2. In **Authentication → Sign-in method**, enable **Email/Password**.
3. In **Authentication → Settings → Authorized domains**, add `unoprojectwork-seven.vercel.app` and any other domain you use for the site.
4. Create a Cloud Firestore database.
5. Copy the Web app config values for `apiKey`, `authDomain`, `projectId`, and `appId` into `firebase-config.js`.
6. In **Firestore → Rules**, publish the contents of `firestore.rules`.
7. Deploy the site to Vercel. Visitors can then create accounts and sign in; posts are public, while publishing and removing posts require the admin claim.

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

## Permissions

Anyone can read posts. Only users with the trusted Firebase custom claim `admin: true` can create or delete posts. Other Firestore collections deny access by default. The admin claim is assigned by the trusted Admin SDK tool; it cannot be granted by signing up through the website.
