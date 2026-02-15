/* ═══════════════════════════════════════════
   EARLYBIRD — FCM SERVICE WORKER
   ═══════════════════════════════════════════ */

importScripts('https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js');

firebase.initializeApp({
    apiKey: "AIzaSyD2SM7FQbklP8SP6XZ19Yc8g2a4lAvHgqs",
    authDomain: "earlybird-df5af.firebaseapp.com",
    projectId: "earlybird-df5af",
    storageBucket: "earlybird-df5af.firebasestorage.app",
    messagingSenderId: "687935982247",
    appId: "1:687935982247:web:f80a1682accc5d8e756982"
});

const messaging = firebase.messaging();

// Handle background messages
messaging.onBackgroundMessage((payload) => {
    console.log('[firebase-messaging-sw.js] Background message:', payload);
    const title = payload.notification.title || 'EarlyBird Alert';
    const options = {
        body: payload.notification.body,
        icon: '/img/logo.png'
    };
    self.registration.showNotification(title, options);
});
