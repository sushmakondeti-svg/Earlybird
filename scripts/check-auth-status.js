const admin = require('firebase-admin');
const serviceAccount = require('../service-account.json');
const { google } = require('googleapis');

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: 'earlybird-df5af'
});

async function checkConfig() {
    console.log('Checking Auth Configuration...');

    // Check users to see if any exist
    try {
        const listUsersResult = await admin.auth().listUsers(10);
        console.log(`Current User Count: ${listUsersResult.users.length}`);
        listUsersResult.users.forEach(user => {
            console.log(`- User: ${user.email} (Providers: ${user.providerData.map(p => p.providerId).join(', ')})`);
        });
    } catch (e) {
        console.error("Error listing users:", e.message);
    }

    // We can't easily check the "Enabled" status of Google Auth via Admin SDK directly without Identity Toolkit API
    // But we can check if the API key is restricted.
    console.log('\nNOTE: If Google Sign-In fails with "operation-not-allowed", it is 100% the Console Toggle or Support Email.');
}

checkConfig();
