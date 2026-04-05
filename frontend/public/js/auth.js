/* ═══════════════════════════════════════
   EARLYBIRD — FIREBASE AUTH
   Replaces Session.getActiveUser()
   ═══════════════════════════════════════ */

// Firebase config — REPLACE with your project config
const firebaseConfig = {
    apiKey: "AIzaSyD2SM7FQbklP8SP6XZ19Yc8g2a4lAvHgqs",
    authDomain: "earlybird-df5af.firebaseapp.com",
    projectId: "earlybird-df5af",
    storageBucket: "earlybird-df5af.firebasestorage.app",
    messagingSenderId: "687935982247",
    appId: "1:687935982247:web:f80a1682accc5d8e756982",
    measurementId: "G-W2VPX3FZH3"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
// FCM is optional on some pages; avoid hard-failing UI when messaging SDK is not loaded.
const messaging = (typeof firebase.messaging === 'function') ? firebase.messaging() : null;

const Auth = {
    currentUser: null,
    tokenRefreshTimer: null,
    currentUserEmail: null,

    init() {
        return new Promise((resolve) => {
            auth.onAuthStateChanged(async (user) => {
                if (user) {
                    this.currentUser = user;
                    const nextEmail = String(user.email || '').toLowerCase();
                    if (this.currentUserEmail && this.currentUserEmail !== nextEmail && API.clearAuthCache) {
                        API.clearAuthCache();
                    }
                    this.currentUserEmail = nextEmail;
                    const token = await user.getIdToken();
                    API.setToken(token);

                    // Refresh token every 50 minutes
                    if (this.tokenRefreshTimer) clearInterval(this.tokenRefreshTimer);
                    this.tokenRefreshTimer = setInterval(async () => {
                        const t = await user.getIdToken(true);
                        API.setToken(t);
                    }, 50 * 60 * 1000);

                    this.initMessaging();
                    resolve(user);
                } else {
                    // No Firebase session — check for a persisted dev JWT (localhost dev mode only)
                    const devToken = (() => { try { return sessionStorage.getItem('eb:devToken'); } catch (_) { return null; } })();
                    if (devToken) {
                        API.setToken(devToken);
                        // Build a minimal user-like object from the token payload
                        try {
                            const parts = devToken.split('.');
                            const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
                            const fakeUser = { email: payload.email, displayName: payload.name || payload.email, uid: payload.sub || 'dev' };
                            resolve(fakeUser);
                            return;
                        } catch (_) {}
                    }
                    this.currentUser = null;
                    this.currentUserEmail = null;
                    if (this.tokenRefreshTimer) {
                        clearInterval(this.tokenRefreshTimer);
                        this.tokenRefreshTimer = null;
                    }
                    if (API.clearAuthCache) API.clearAuthCache();
                    resolve(null);
                }
            });
        });
    },

    async signIn(email, password) {
        const cred = await auth.signInWithEmailAndPassword(email, password);
        const token = await cred.user.getIdToken();
        API.setToken(token);
        if (API.clearAuthCache) API.clearAuthCache();
        this.currentUser = cred.user;
        this.currentUserEmail = String(cred.user?.email || '').toLowerCase();
        return cred.user;
    },

    async syncApiToken(user, options) {
        const authUser = (user && typeof user.getIdToken === 'function') ? user : this.currentUser;
        if (!authUser || typeof authUser.getIdToken !== 'function') return '';
        const forceRefresh = Boolean(options && options.forceRefresh);
        const token = await authUser.getIdToken(forceRefresh);
        API.setToken(token || null);
        return token || '';
    },

    async sendPasswordReset(email) {
        const targetEmail = String(email || '').trim();
        if (!targetEmail) throw new Error('Enter your email address first');
        await auth.sendPasswordResetEmail(targetEmail);
        return { ok: true, email: targetEmail };
    },

    async signInWithGoogle() {
        try {
            const provider = new firebase.auth.GoogleAuthProvider();
            const result = await auth.signInWithPopup(provider);
            const token = await result.user.getIdToken();
            API.setToken(token);
            if (API.clearAuthCache) API.clearAuthCache();
            this.currentUser = result.user;
            this.currentUserEmail = String(result.user?.email || '').toLowerCase();
            return result.user;
        } catch (error) {
            console.error("Google Sign-In Error:", error);
            console.error("Error Code:", error.code);
            console.error("Error Message:", error.message);
            alert("Login Failed: " + error.message);
            throw error;
        }
    },

    async signOut() {
        try { await auth.signOut(); } catch (_) {}
        try { sessionStorage.removeItem('eb:devToken'); } catch (_) {}
        this.currentUser = null;
        this.currentUserEmail = null;
        if (this.tokenRefreshTimer) {
            clearInterval(this.tokenRefreshTimer);
            this.tokenRefreshTimer = null;
        }
        if (API.clearAuthCache) API.clearAuthCache();
        API.setToken(null);
        window.location.href = '/';
    },

    isLoggedIn() {
        return !!this.currentUser;
    },

    getEmail() {
        return this.currentUser ? this.currentUser.email : null;
    },

    async initMessaging() {
        if (!messaging) return;
        try {
            const token = await messaging.getToken({ vapidKey: 'BD18kndC1LOnu6S_6E7u8k6zX-8k_6-8k_6-8k_6-8k_6-8k_6-8k_6' }); // Example VAPID key
            if (token) {
                console.log('[FCM] Token:', token);
                // Save token to backend
                await API.post('/users/fcm-token', { token });
            }
        } catch (e) {
            console.warn('[FCM] Permission denied or error:', e.message);
        }

        messaging.onMessage((payload) => {
            console.log('[FCM] Foreground message:', payload);
            if (window.toast) toast(payload.notification.body, 'in');
            else alert(payload.notification.body);
        });
    }
};

window.Auth = Auth;
