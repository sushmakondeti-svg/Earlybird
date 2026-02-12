/* ═══════════════════════════════════════
   EARLYBIRD — FIREBASE AUTH
   Replaces Session.getActiveUser()
   ═══════════════════════════════════════ */

// Firebase config — REPLACE with your project config
const firebaseConfig = {
    apiKey: "AIzaSyAqvmxu20qtGuIYlfgDKMmBWKqdMJJNTyY",
    authDomain: "earlybirdgas-22a1d.firebaseapp.com",
    projectId: "earlybirdgas-22a1d",
    storageBucket: "earlybirdgas-22a1d.firebasestorage.app",
    messagingSenderId: "276294013308",
    appId: "1:276294013308:web:258775671e634a569514f9",
    measurementId: "G-JEZ6F0VP6T"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();

const Auth = {
    currentUser: null,

    init() {
        return new Promise((resolve) => {
            auth.onAuthStateChanged(async (user) => {
                if (user) {
                    this.currentUser = user;
                    const token = await user.getIdToken();
                    API.setToken(token);

                    // Refresh token every 50 minutes
                    setInterval(async () => {
                        const t = await user.getIdToken(true);
                        API.setToken(t);
                    }, 50 * 60 * 1000);

                    resolve(user);
                } else {
                    this.currentUser = null;
                    resolve(null);
                }
            });
        });
    },

    async signIn(email, password) {
        const cred = await auth.signInWithEmailAndPassword(email, password);
        const token = await cred.user.getIdToken();
        API.setToken(token);
        this.currentUser = cred.user;
        return cred.user;
    },

    async signInWithGoogle() {
        const provider = new firebase.auth.GoogleAuthProvider();
        const result = await auth.signInWithPopup(provider);
        const token = await result.user.getIdToken();
        API.setToken(token);
        this.currentUser = result.user;
        return result.user;
    },

    async signOut() {
        await auth.signOut();
        this.currentUser = null;
        API.setToken(null);
        window.location.href = '/';
    },

    isLoggedIn() {
        return !!this.currentUser;
    },

    getEmail() {
        return this.currentUser ? this.currentUser.email : null;
    },
};

window.Auth = Auth;
