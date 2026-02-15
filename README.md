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

`
earlybirdrealapp/
|-- backend/                  # Local runtime + domain services + split route modules
|   |-- serve-local-v7.js
|   |-- services/
|   -- routes/
|-- frontend/public/          # Static frontend
|-- functions/                # Firebase deployment runtime
|-- data/
|   |-- backups/
|   |-- logs/
|   |-- reports/
|   -- tmp/
|-- scripts/
|   |-- diagnostics/
|   -- sandbox/
|-- docs/
|   |-- schema/
|   -- COMPATIBILITY_PATH_MAP.md
-- serve-local-v7.js         # Root proxy to backend runtime
`

Canonical path migrations and compatibility wrappers are documented in docs/COMPATIBILITY_PATH_MAP.md.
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

## Release Gate (Phase 8)

Canonical runtime is `serve-local-v7.js`.

Run full quality gate before release:

```bash
npm run test:release:full-gate
```

Included CI workflow:

- `.github/workflows/release-gate.yml`

Operational sign-off checklist:

- `RELEASE_CHECKLIST_PHASE8.md`
