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
const adminPostForm = document.getElementById("adminPostForm");
const postTitle = document.getElementById("postTitle");
const postBody = document.getElementById("postBody");
const postsList = document.getElementById("postsList");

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
    adminPostForm,
    postTitle,
    postBody,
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
        const app = appSdk.initializeApp(firebaseConfig);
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
        addDoc,
        collection,
        deleteDoc,
        doc,
        onSnapshot,
        orderBy,
        query,
        serverTimestamp
    } = firestoreSdk;

    let authMode = "signin";
    let currentUser = null;
    let isAdmin = false;
    let latestPostsSnapshot = null;

    function showFeedback(message, type) {
        authFeedback.textContent = message;
        authFeedback.className = `auth-feedback${type ? ` is-${type}` : ""}`;
        authFeedback.hidden = !message;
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

    async function removePost(postId) {
        if (!currentUser || !isAdmin) {
            showFeedback("Only admins can remove posts.", "error");
            return;
        }

        if (!window.confirm("Remove this post? This cannot be undone.")) {
            return;
        }

        try {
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
        if (!title || !body) {
            showFeedback("Enter both a title and post text.", "error");
            return;
        }

        const submitButton = adminPostForm.querySelector('button[type="submit"]');
        submitButton.disabled = true;

        try {
            await addDoc(collection(database, "posts"), {
                title,
                body,
                authorUid: currentUser.uid,
                createdAt: serverTimestamp()
            });
            adminPostForm.reset();
            showFeedback("Post published.", "success");
        } catch (error) {
            showFeedback(`The post could not be published: ${error.message}`, "error");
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
        authForm.hidden = true;
        adminPostForm.hidden = !isAdmin;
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
