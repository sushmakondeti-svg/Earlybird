# EarlyBird — Firebase/GCP Edition

Milk delivery management system powered by Firebase.

## Architecture

```
┌──────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│  Firebase Hosting │────▶│  Cloud Functions  │────▶│    Firestore     │
│   (CDN, Static)  │     │   (Express API)   │     │   (NoSQL DB)     │
│                  │     │                  │     │                  │
│  index.html      │     │  /api/customers  │     │  customers/      │
│  mastersheet.html│     │  /api/deliveries │     │  subscriptions/  │
│  marketing.html  │     │  /api/billing    │     │  deliveries/     │
│  delivery.html   │     │  /api/mastersheet│     │  monthly_bills/  │
│  customer.html   │     │  /api/marketing  │     │  products/       │
└──────────────────┘     └──────────────────┘     └──────────────────┘
         │                        │
    Firebase Auth          Scheduled Functions
    (Google Sign-in)       (Daily deliveries, Monthly bills)
```

## Quick Start

### 1. Prerequisites
- Node.js 18+
- Firebase CLI: `npm install -g firebase-tools`
- Firebase project created at [console.firebase.google.com](https://console.firebase.google.com)

### 2. Setup

```bash
# Login to Firebase
firebase login

# Set your project ID
firebase use --add YOUR_PROJECT_ID

# Install Cloud Functions dependencies
cd functions && npm install && cd ..
```

### 3. Configure Auth

Edit `public/js/auth.js` and replace `firebaseConfig` with your project's config from Firebase Console → Settings → General → Your apps.

### 4. Migrate Data

1. Export each Google Sheet tab as CSV
2. Place CSV files in `scripts/data/`:
   - `customers.csv`
   - `products.csv`
   - `areas.csv`
   - `subscriptions.csv`
   - `users.csv`
3. Download `serviceAccountKey.json` from Firebase Console → Settings → Service Accounts
4. Run: `node scripts/migrate-sheets.js`

### 5. Deploy

```bash
# Deploy everything (hosting + functions + firestore rules)
firebase deploy

# Deploy only functions
firebase deploy --only functions

# Deploy only hosting
firebase deploy --only hosting
```

### 6. Local Development

```bash
# Run Firebase emulators
firebase emulators:start

# Access at http://localhost:5000
```

## Project Structure

```
earlybirdrealapp/
├── firebase.json           # Firebase config
├── firestore.rules         # Security rules
├── firestore.indexes.json  # Composite indexes
├── functions/
│   ├── index.js            # Express API entry point
│   ├── middleware/auth.js   # Firebase Auth verification
│   ├── routes/
│   │   ├── customers.js    # Customer CRUD + search
│   │   ├── subscriptions.js # Subscription management
│   │   ├── deliveries.js   # Daily delivery operations
│   │   ├── billing.js      # Monthly billing & payments
│   │   ├── mastersheet.js  # 31-day grid endpoint
│   │   ├── marketing.js    # Marketing dashboard & onboarding
│   │   ├── products.js     # Product management
│   │   ├── areas.js        # Area management
│   │   ├── users.js        # User management
│   │   ├── config.js       # System config
│   │   └── analytics.js    # Business analytics
│   ├── scheduled/
│   │   ├── deliveries.js   # Auto-generate daily deliveries
│   │   └── billing.js      # Auto-generate monthly bills
│   └── utils/helpers.js    # Shared utilities
├── public/
│   ├── index.html          # Login page
│   ├── mastersheet.html    # Admin dashboard (all tabs)
│   ├── marketing.html      # Marketing view
│   ├── delivery.html       # Delivery person view
│   ├── customer.html       # Customer portal
│   ├── css/styles.css      # Shared styles
│   └── js/
│       ├── api.js          # API client (replaces google.script.run)
│       ├── auth.js         # Firebase Auth
│       └── utils.js        # Shared helpers
└── scripts/
    └── migrate-sheets.js   # Data migration script
```

## Key Differences from Google Apps Script

| Feature | Old (GAS) | New (Firebase) |
|---------|-----------|----------------|
| Data Store | Google Sheets | Firestore (indexed, instant) |
| Backend | Apps Script (.gs) | Cloud Functions (Node.js) |
| Frontend | Apps Script HTML Service | Firebase Hosting (CDN) |
| Auth | Session.getActiveUser() | Firebase Auth (Google Sign-in) |
| API Calls | google.script.run | fetch() to REST API |
| Caching | CacheService (limited) | Firestore (already fast) |
| Scheduling | Triggers | Cloud Scheduler |
| Max Load | ~1000 rows slow | 100k+ records fast |

## Role-Based Access

| Role | Pages | Capabilities |
|------|-------|-------------|
| ADMIN | All | Full CRUD, config, analytics |
| MARKETING | Marketing | Onboard customers, view own data |
| DELIVERY | Delivery | Mark deliveries done/skip |
| CUSTOMER | Portal | View own subscriptions & balance |
