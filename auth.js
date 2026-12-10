import { firebaseConfig } from "./firebase-config.js";

const firebaseCdn = "https://www.gstatic.com/firebasejs/11.0.2/";
const accountToggle = document.getElementById("accountToggle");
const signOutButton = document.getElementById("signOutButton");
const accountStatus = document.getElementById("accountStatus");
const authFeedback = document.getElementById("authFeedback");
const authForm = document.getElementById("authForm");
const authFormTitle = document.getElementById("authFormTitle");
const authEmail = document.getElementById("authEmail");
const authPassword = document.getElementById("authPassword");
const authSubmit = document.getElementById("authSubmit");
const authModeToggle = document.getElementById("authModeToggle");
const pushNotificationsButton = document.getElementById("pushNotificationsButton");
const pushNotificationStatus = document.getElementById("pushNotificationStatus");
const adminPostForm = document.getElementById("adminPostForm");
const postTitle = document.getElementById("postTitle");
const postBody = document.getElementById("postBody");
const postMedia = document.getElementById("postMedia");
const postMediaHelp = document.getElementById("postMediaHelp");
const postsList = document.getElementById("postsList");
const MAX_MEDIA_FILES = 5;
const MAX_MEDIA_FILE_SIZE = 25 * 1024 * 1024;
const vercelBlobClientUrl = "https://esm.sh/@vercel/blob@2.9.0/client";
const mediaTypesByExtension = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mpeg": "video/mpeg",
    ".mpg": "video/mpeg",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".aac": "audio/aac",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".rtf": "application/rtf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};
const pushPreferenceKey = `uno-post-notifications-enabled:${firebaseConfig.projectId}`;

const requiredElements = [
    accountToggle,
    signOutButton,
    accountStatus,
    authFeedback,
    authForm,
    authFormTitle,
    authEmail,
    authPassword,
    authSubmit,
    authModeToggle,
    pushNotificationsButton,
    pushNotificationStatus,
    adminPostForm,
    postTitle,
    postBody,
    postMedia,
    postMediaHelp,
    postsList
];

if (requiredElements.some(element => !element)) {
    console.error("The account and posts interface is incomplete.");
} else {
    const requiredConfigKeys = ["apiKey", "authDomain", "projectId", "appId"];
    const hasFirebaseConfig = requiredConfigKeys.every(key => {
        return typeof firebaseConfig[key] === "string" && firebaseConfig[key].trim().length > 0;
    });

    if (!hasFirebaseConfig) {
        accountStatus.textContent = "Firebase is not configured yet. Follow FIREBASE_SETUP.md to enable accounts and posts.";
        accountToggle.disabled = true;
        postsList.replaceChildren(createMessage("Posts are unavailable until Firebase is configured.", "posts-empty"));
    } else {
        initializeAccountService().catch(error => {
            console.error("The account service could not be started.", error);
            accountStatus.textContent = `The account service could not be started: ${error.message}`;
            accountToggle.disabled = true;
            postsList.replaceChildren(createMessage("Posts are unavailable because Firebase could not start.", "posts-empty"));
        });
    }
}

function createMessage(message, className) {
    const element = document.createElement("p");
    element.className = className;
    element.textContent = message;
    return element;
}

async function initializeAccountService() {
    let auth;
    let database;
    let app;
    let authSdk;
    let firestoreSdk;

    try {
        const [appSdk, loadedAuthSdk, loadedFirestoreSdk] = await Promise.all([
            import(`${firebaseCdn}firebase-app.js`),
            import(`${firebaseCdn}firebase-auth.js`),
            import(`${firebaseCdn}firebase-firestore.js`)
        ]);
        authSdk = loadedAuthSdk;
        firestoreSdk = loadedFirestoreSdk;
        app = appSdk.initializeApp(firebaseConfig);
        auth = authSdk.getAuth(app);
        database = firestoreSdk.getFirestore(app);
    } catch (error) {
        console.error("Firebase modules could not be loaded or initialized.", error);
        accountStatus.textContent = "Firebase could not start. Check the settings in firebase-config.js and your connection.";
        accountToggle.disabled = true;
        postsList.replaceChildren(createMessage("Posts are unavailable because Firebase could not start.", "posts-empty"));
        return;
    }

    const {
        createUserWithEmailAndPassword,
        onAuthStateChanged,
        sendEmailVerification,
        signInWithEmailAndPassword,
        signOut
    } = authSdk;
    const {
        collection,
        deleteDoc,
        doc,
        getDoc,
        onSnapshot,
        orderBy,
        query,
        serverTimestamp,
        setDoc
    } = firestoreSdk;

    let authMode = "signin";
    let currentUser = null;
    let isAdmin = false;
    let latestPostsSnapshot = null;
    let currentPushSubscriptionId = null;
    let pushNotificationsEnabled = false;

    function showFeedback(message, type) {
        authFeedback.textContent = message;
        authFeedback.className = `auth-feedback${type ? ` is-${type}` : ""}`;
        authFeedback.hidden = !message;
    }

    function showPushFeedback(message, type) {
        pushNotificationStatus.textContent = message;
        pushNotificationStatus.className = `push-notification-status${type ? ` is-${type}` : ""}`;
        pushNotificationStatus.hidden = !message;
    }

    function setPushButtonState(enabled) {
        pushNotificationsEnabled = enabled;
        pushNotificationsButton.textContent = enabled
            ? "Disable post notifications"
            : "Enable post notifications";
        pushNotificationsButton.setAttribute("aria-pressed", String(enabled));
    }

    function hasSavedPushPreference() {
        try {
            return localStorage.getItem(pushPreferenceKey) === "true";
        } catch (error) {
            console.error("The browser notification preference could not be read.", error);
            return false;
        }
    }

    function getPostMediaContentType(file) {
        const extensionStart = file.name.lastIndexOf(".");
        if (extensionStart < 0) {
            return null;
        }
        return mediaTypesByExtension[file.name.slice(extensionStart).toLowerCase()] || null;
    }

    function decodeApplicationServerKey(value) {
        const padding = "=".repeat((4 - value.length % 4) % 4);
        const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
        return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    }

    async function getPushSubscriptionId(endpoint) {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
        return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    }

    async function savePushSubscription(subscription) {
        const subscriptionData = subscription.toJSON();
        if (!subscriptionData.endpoint || !subscriptionData.keys?.p256dh || !subscriptionData.keys?.auth) {
            throw new Error("The browser returned an incomplete push subscription.");
        }

        const subscriptionId = await getPushSubscriptionId(subscriptionData.endpoint);
        const subscriptionReference = doc(database, "pushSubscriptions", subscriptionId);
        await setDoc(subscriptionReference, {
            uid: currentUser.uid,
            endpoint: subscriptionData.endpoint,
            p256dh: subscriptionData.keys.p256dh,
            auth: subscriptionData.keys.auth,
            updatedAt: serverTimestamp()
        });

        try {
            localStorage.setItem(pushPreferenceKey, "true");
        } catch (error) {
            try {
                await deleteDoc(subscriptionReference);
                await subscription.unsubscribe();
            } catch (cleanupError) {
                console.error("The notification subscription could not be rolled back after local storage failed.", cleanupError);
            }
            throw new Error(`The browser could not save your notification preference: ${error.message}`);
        }

        currentPushSubscriptionId = subscriptionId;
        setPushButtonState(true);
        showPushFeedback("Post notifications are enabled on this browser.", "success");
    }

    async function enablePushNotifications({ requestPermission = false } = {}) {
        if (!currentUser) {
            throw new Error("Sign in before enabling post notifications.");
        }
        if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
            throw new Error("This browser does not support web push notifications.");
        }
        if (!firebaseConfig.webPushPublicKey || !firebaseConfig.webPushPublicKey.trim()) {
            throw new Error("The site owner still needs to configure the Web Push public key.");
        }

        let permission = Notification.permission;
        if (requestPermission && permission === "default") {
            permission = await Notification.requestPermission();
        }
        if (permission !== "granted") {
            throw new Error(permission === "denied"
                ? "Notifications are blocked in this browser. Allow them in browser settings to continue."
                : "Allow notifications in the browser prompt to continue.");
        }

        const serviceWorkerRegistration = await navigator.serviceWorker.register("/service-worker.js");
        let subscription = await serviceWorkerRegistration.pushManager.getSubscription();
        if (!subscription) {
            subscription = await serviceWorkerRegistration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: decodeApplicationServerKey(firebaseConfig.webPushPublicKey)
            });
        }
        await savePushSubscription(subscription);
    }

    async function disablePushNotifications() {
        if (!currentUser) {
            throw new Error("Sign in before disabling post notifications.");
        }
        const serviceWorkerRegistration = await navigator.serviceWorker.getRegistration("/");
        const subscription = serviceWorkerRegistration
            ? await serviceWorkerRegistration.pushManager.getSubscription()
            : null;

        if (subscription) {
            const subscriptionId = await getPushSubscriptionId(subscription.endpoint);
            const subscriptionReference = doc(database, "pushSubscriptions", subscriptionId);
            const savedSubscription = await getDoc(subscriptionReference);
            if (savedSubscription.exists() && savedSubscription.data().uid === currentUser.uid) {
                await deleteDoc(subscriptionReference);
            }
            await subscription.unsubscribe();
        }

        try {
            localStorage.removeItem(pushPreferenceKey);
        } catch (error) {
            console.error("The notification preference could not be removed from this browser.", error);
            throw new Error(`The browser could not clear its saved notification settings: ${error.message}`);
        }
        currentPushSubscriptionId = null;
        setPushButtonState(false);
        showPushFeedback("Post notifications are disabled on this browser.", "success");
    }

    function setAuthMode(mode) {
        authMode = mode;
        const isSignUp = mode === "signup";
        authFormTitle.textContent = isSignUp ? "Create your account" : "Sign in";
        authSubmit.textContent = isSignUp ? "Create account" : "Sign in";
        authModeToggle.textContent = isSignUp ? "Already registered? Sign in" : "Create an account";
        authPassword.autocomplete = isSignUp ? "new-password" : "current-password";
        showFeedback("", "");
    }

    function isTrustedBlobUrl(value) {
        try {
            const url = new URL(value);
            return url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com");
        } catch (error) {
            return false;
        }
    }

    function renderPostMedia(card, mediaItems) {
        if (!Array.isArray(mediaItems) || mediaItems.length === 0) {
            return;
        }

        const mediaContainer = document.createElement("div");
        mediaContainer.className = "post-media";
        card.append(mediaContainer);

        mediaItems.forEach(item => {
            const attachment = document.createElement("div");
            mediaContainer.append(attachment);

            if (!item || typeof item.url !== "string" || !isTrustedBlobUrl(item.url)) {
                attachment.append(createMessage("This attachment has invalid file information.", "post-media-error"));
                return;
            }

            if (typeof item.type === "string" && item.type.startsWith("image/")) {
                const image = document.createElement("img");
                image.src = item.url;
                image.alt = typeof item.name === "string" ? item.name : "Post image";
                image.loading = "lazy";
                attachment.append(image);
            } else if (typeof item.type === "string" && item.type.startsWith("video/")) {
                const video = document.createElement("video");
                video.controls = true;
                video.preload = "metadata";
                video.src = item.url;
                attachment.append(video);
            } else if (typeof item.type === "string" && item.type.startsWith("audio/")) {
                const audio = document.createElement("audio");
                audio.controls = true;
                audio.preload = "metadata";
                audio.src = item.url;
                attachment.append(audio);
            } else {
                const link = document.createElement("a");
                link.href = item.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = `Open attachment: ${typeof item.name === "string" ? item.name : "Post attachment"}`;
                attachment.append(link);
            }
        });
    }

    function renderPosts(snapshot) {
        latestPostsSnapshot = snapshot;

        if (snapshot.empty) {
            postsList.replaceChildren(createMessage("No posts yet. An admin can publish the first update.", "posts-empty"));
            return;
        }

        const cards = snapshot.docs.map(postSnapshot => {
            const post = postSnapshot.data();
            const card = document.createElement("article");
            card.className = "post-card";

            const title = document.createElement("h3");
            title.textContent = post.title;
            card.append(title);

            if (post.createdAt && typeof post.createdAt.toDate === "function") {
                const date = document.createElement("time");
                const postDate = post.createdAt.toDate();
                date.dateTime = postDate.toISOString();
                date.textContent = new Intl.DateTimeFormat(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short"
                }).format(postDate);
                card.append(date);
            }

            const body = document.createElement("p");
            body.textContent = post.body;
            card.append(body);
            renderPostMedia(card, post.media);

            if (isAdmin) {
                const deleteButton = document.createElement("button");
                deleteButton.className = "post-delete";
                deleteButton.type = "button";
                deleteButton.textContent = "Remove post";
                deleteButton.addEventListener("click", () => removePost(postSnapshot.id));
                card.append(deleteButton);
            }

            return card;
        });

        postsList.replaceChildren(...cards);
    }

    async function callAdminApi(endpoint, payload) {
        if (!currentUser) {
            throw new Error("Sign in before using this feature.");
        }
        const idToken = await currentUser.getIdToken();
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${idToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || `The server request failed (${response.status}).`);
        }
        return result;
    }

    async function removePost(postId) {
        if (!currentUser || !isAdmin) {
            showFeedback("Only admins can remove posts.", "error");
            return;
        }

        if (!window.confirm("Remove this post? This cannot be undone.")) {
            return;
        }

        try {
            const postSnapshot = latestPostsSnapshot?.docs.find(item => item.id === postId);
            const mediaItems = postSnapshot?.data().media;
            if (Array.isArray(mediaItems) && mediaItems.length > 0) {
                const urls = mediaItems.map(item => item?.url);
                if (urls.some(url => typeof url !== "string" || !isTrustedBlobUrl(url))) {
                    throw new Error("A post attachment has invalid file information.");
                }
                await callAdminApi("/api/blob-delete", { urls });
            }
            await deleteDoc(doc(database, "posts", postId));
            showFeedback("Post removed.", "success");
        } catch (error) {
            showFeedback(`The post could not be removed: ${error.message}`, "error");
        }
    }

    accountToggle.addEventListener("click", () => {
        authForm.hidden = !authForm.hidden;
        if (!authForm.hidden) {
            authEmail.focus();
        }
    });

    authModeToggle.addEventListener("click", () => {
        setAuthMode(authMode === "signin" ? "signup" : "signin");
    });

    pushNotificationsButton.addEventListener("click", async () => {
        pushNotificationsButton.disabled = true;
        try {
            if (pushNotificationsEnabled) {
                await disablePushNotifications();
            } else {
                await enablePushNotifications({ requestPermission: true });
            }
        } catch (error) {
            console.error("Browser post notification settings could not be changed.", error);
            showPushFeedback(error.message, "error");
        } finally {
            pushNotificationsButton.disabled = false;
        }
    });

    authForm.addEventListener("submit", async event => {
        event.preventDefault();
        authSubmit.disabled = true;
        showFeedback("", "");

        const email = authEmail.value.trim();
        const password = authPassword.value;

        try {
            if (authMode === "signup") {
                const credential = await createUserWithEmailAndPassword(auth, email, password);
                try {
                    await sendEmailVerification(credential.user);
                    showFeedback("Account created. Check your email to verify it.", "success");
                } catch (error) {
                    showFeedback(`Account created, but the verification email could not be sent: ${error.message}`, "error");
                }
            } else {
                await signInWithEmailAndPassword(auth, email, password);
                showFeedback("Signed in.", "success");
            }
        } catch (error) {
            const friendlyMessages = {
                "auth/email-already-in-use": "That email already has an account. Sign in instead.",
                "auth/invalid-credential": "The email or password is incorrect.",
                "auth/invalid-email": "Enter a valid email address.",
                "auth/too-many-requests": "Too many attempts. Wait a while and try again.",
                "auth/weak-password": "Choose a stronger password with at least eight characters."
            };
            showFeedback(friendlyMessages[error.code] || `The account request failed: ${error.message}`, "error");
        } finally {
            authSubmit.disabled = false;
        }
    });

    signOutButton.addEventListener("click", async () => {
        if (pushNotificationsEnabled || currentPushSubscriptionId) {
            try {
                await disablePushNotifications();
            } catch (error) {
                showPushFeedback(error.message, "error");
                return;
            }
        }
        try {
            await signOut(auth);
            showFeedback("Signed out.", "success");
        } catch (error) {
            showFeedback(`Could not sign out: ${error.message}`, "error");
        }
    });

    adminPostForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (!currentUser || !isAdmin) {
            showFeedback("Only admins can publish posts.", "error");
            return;
        }

        const title = postTitle.value.trim();
        const body = postBody.value.trim();
        const files = Array.from(postMedia.files || []);
        if (!title || !body) {
            showFeedback("Enter both a title and post text.", "error");
            return;
        }
        if (files.length > MAX_MEDIA_FILES) {
            showFeedback(`Attach no more than ${MAX_MEDIA_FILES} files to a post.`, "error");
            return;
        }
        const filesToUpload = files.map(file => ({
            file,
            contentType: getPostMediaContentType(file)
        }));
        const invalidFile = filesToUpload.find(({ file, contentType }) => {
            return !contentType || file.size === 0 || file.size > MAX_MEDIA_FILE_SIZE;
        });
        if (invalidFile) {
            showFeedback(!invalidFile.contentType
                ? `${invalidFile.file.name} is not a supported image, video, audio file, or document.`
                : `${invalidFile.file.name} must be between 1 byte and 25 MB.`, "error");
            return;
        }

        const submitButton = adminPostForm.querySelector('button[type="submit"]');
        submitButton.disabled = true;

        const postReference = doc(collection(database, "posts"));
        const uploadedBlobUrls = [];
        try {
            const media = [];
            for (const { file, contentType } of filesToUpload) {
                const { upload } = await import(vercelBlobClientUrl);
                const idToken = await currentUser.getIdToken();
                const safeFileName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "attachment";
                const blob = await upload(`post-media/${postReference.id}/${crypto.randomUUID()}-${safeFileName}`, file, {
                    access: "public",
                    contentType,
                    handleUploadUrl: "/api/blob-upload",
                    clientPayload: JSON.stringify({ idToken })
                });
                uploadedBlobUrls.push(blob.url);
                media.push({
                    name: file.name,
                    url: blob.url,
                    pathname: blob.pathname,
                    type: contentType,
                    size: file.size
                });
            }

            const postData = {
                title,
                body,
                authorUid: currentUser.uid,
                createdAt: serverTimestamp()
            };
            if (media.length > 0) {
                postData.media = media;
            }
            await setDoc(postReference, postData);
            adminPostForm.reset();
            showFeedback("Post published.", "success");
            try {
                await callAdminApi("/api/push", { title });
            } catch (error) {
                console.error("The post was published, but push notifications could not be sent.", error);
                showFeedback(`Post published, but notifications could not be sent: ${error.message}`, "error");
            }
        } catch (error) {
            const cleanupErrors = [];
            if (uploadedBlobUrls.length > 0) {
                try {
                    await callAdminApi("/api/blob-delete", { urls: uploadedBlobUrls });
                } catch (cleanupError) {
                    cleanupErrors.push(cleanupError);
                    console.error("Uploaded attachments could not be removed after post publishing failed.", cleanupError);
                }
            }
            const cleanupMessage = cleanupErrors.length > 0
                ? ` ${uploadedBlobUrls.length} uploaded file(s) may need manual cleanup.`
                : "";
            showFeedback(`The post could not be published: ${error.message}.${cleanupMessage}`, "error");
        } finally {
            submitButton.disabled = false;
        }
    });

    onSnapshot(
        query(collection(database, "posts"), orderBy("createdAt", "desc")),
        renderPosts,
        error => {
            console.error("Posts could not be loaded.", error);
            postsList.replaceChildren(createMessage(`Posts could not be loaded: ${error.message}`, "posts-empty"));
        }
    );

    onAuthStateChanged(auth, async user => {
        currentUser = user;
        isAdmin = false;

        if (user) {
            try {
                const token = await user.getIdTokenResult();
                if (auth.currentUser !== user) {
                    return;
                }
                isAdmin = token.claims.admin === true;
            } catch (error) {
                if (auth.currentUser !== user) {
                    return;
                }
                console.error("The account role could not be checked.", error);
                showFeedback(`Your account role could not be checked: ${error.message}`, "error");
            }
        }

        accountToggle.hidden = Boolean(user);
        signOutButton.hidden = !user;
        pushNotificationsButton.hidden = !user;
        authForm.hidden = true;
        adminPostForm.hidden = !isAdmin;
        if (!user) {
            currentPushSubscriptionId = null;
            setPushButtonState(false);
            showPushFeedback("", "");
        } else {
            const shouldRestorePush = hasSavedPushPreference();
            setPushButtonState(false);
            if (shouldRestorePush && "Notification" in window && Notification.permission === "granted") {
                pushNotificationsButton.disabled = true;
                enablePushNotifications().catch(error => {
                    console.error("The saved browser notification subscription could not be restored.", error);
                    setPushButtonState(false);
                    showPushFeedback(`Post notifications could not be restored: ${error.message}`, "error");
                }).finally(() => {
                    pushNotificationsButton.disabled = false;
                });
            }
        }
        if (latestPostsSnapshot) {
            renderPosts(latestPostsSnapshot);
        }

        if (user) {
            accountStatus.textContent = isAdmin
                ? `Signed in as ${user.email} — admin access enabled.`
                : `Signed in as ${user.email}. Posts are public; only admins can publish or remove them.`;
        } else {
            accountStatus.textContent = "Anyone can create an account. Only admins can publish or remove posts.";
        }

    });

    setAuthMode("signin");
}
