@echo off
echo === EarlyBird Production Deploy ===

echo [1/2] Deploying to Cloud Run...
gcloud run deploy earlybird-api ^
  --source . ^
  --project earlybird-df5af ^
  --region us-central1 ^
  --allow-unauthenticated ^
  --update-env-vars USE_POSTGRES=true ^
  --update-secrets DATABASE_URL=DATABASE_URL:latest

echo [2/2] Deploying Firebase Hosting...
firebase deploy --only hosting --project earlybird-df5af

echo === Deploy complete ===
