
echo "Deploying to Cloud Run..."
gcloud run deploy earlybird-api ^
  --source . ^
  --project earlybird-df5af ^
  --region us-central1 ^
  --allow-unauthenticated ^
  --set-env-vars USE_POSTGRES=true,DATABASE_URL="postgresql://postgres:9063261909%%40Rr@db.vzcqcyqcalzuejkqnpcb.supabase.co:5432/postgres"

echo "Deploying Firebase Hosting..."
firebase deploy --only hosting
