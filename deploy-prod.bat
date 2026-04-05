@echo off
echo === EarlyBird Production Deploy ===

echo [1/2] Deploying to Cloud Run...
gcloud run deploy earlybird-api ^
  --source . ^
  --project earlybird-df5af ^
  --region us-central1 ^
  --allow-unauthenticated ^
  --min-instances 1 ^
  --set-env-vars "USE_POSTGRES=true,ENABLE_TRIGGER_AUTOSTART=0,RUN_STARTUP_MORNING_AUTOMATION=0,ENABLE_OUTBOX_WORKER_AUTOSTART=0,ENABLE_TRACKING_RETENTION_AUTOSTART=0,ENABLE_DELIVERY_UNIQUENESS_STARTUP=0,ENABLE_TRIGGER_CONFIG_HYDRATION=0" ^
  --update-secrets DATABASE_URL=DATABASE_URL:latest

echo [2/2] Deploying Firebase Hosting...
firebase deploy --only hosting --project earlybird-df5af

echo === Deploy complete ===

