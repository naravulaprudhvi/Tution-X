# Tution X — Deployment, Secrets & Backup Runbook

> **Important**: Nothing in this repository has been deployed to production. Follow this guide when moving from the free local Firebase Emulator Suite to a live Firebase project.

## 1. Spark (Free) vs. Blaze (Pay-as-you-go) Plan
- **Local Development**: Runs **100% free** on the Firebase Emulator Suite (`npm run dev`).
- **Production Blaze Required**:
  - Cloud Functions v2 (`asia-south1`)
  - Scheduled Cloud Functions (`sendFeeReminders` via Cloud Scheduler + Pub/Sub)
  - Firebase Secret Manager & outbound HTTPS requests (`createPaymentOrder` -> Razorpay Orders API)
  - Cloud Storage GCS scheduled Firestore backups
  - Phone Auth SMS beyond daily free quota

## 2. Production Secrets Setup (Razorpay Test/Live Keys)
Never put secret keys in `frontend/` or Git. Configure them in Firebase Secret Manager:
```bash
firebase functions:secrets:set RAZORPAY_KEY_ID
firebase functions:secrets:set RAZORPAY_KEY_SECRET
firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET
```
Register your Razorpay Webhook URL in the Razorpay Dashboard pointing to:
`https://asia-south1-<YOUR_PROJECT_ID>.cloudfunctions.net/razorpayWebhook`
Subscribe to `payment.captured`, `order.paid`, `payment.failed`, `refund.created`, `refund.processed`, and `refund.failed` events.

## 3. Firebase Console Setup Checklist
1. Enable **Authentication**: Email/Password and Phone providers; add your Hosting domain to Authorized Domains.
2. Enable **App Check** (reCAPTCHA Enterprise for Web, Play Integrity for Android) and enforce on Auth/Firestore/Functions.
3. Configure **SMS Region Policy** (e.g., allow `+91` only) and SMS pumping protection to limit OTP abuse.
4. Update [frontend/assets/js/firebase-config.js](file:///c:/tution-x/frontend/assets/js/firebase-config.js) with your real Firebase project config (plus `messagingSenderId` and `vapidKey` for FCM web push).
5. Deploy rules, indexes, functions, and hosting:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes,storage,functions,hosting
   ```

## 4. Jitsi Upgrade Path (JaaS)
Free `meet.jit.si` rooms use unguessable 32-hex server-generated room IDs (`tutionx-<hex>`), but `meet.jit.si` itself does not enforce room-level moderator authentication. For production moderator locks and waiting rooms:
1. Provision an **8x8 JaaS (Jitsi as a Service)** App ID and RSA private key.
2. Store the JaaS private key in Secret Manager and mint short-lived per-user JWTs (`moderator: true` for teachers, `moderator: false` for students) in `createLiveClass` / a `getLiveClassToken` callable.

## 5. Firestore Backup & Restore Runbook (Not Yet Provisioned)
> **Status**: Documented runbook only — automated backups are **not** configured until you create a GCS bucket and schedule in GCP.

1. Create a regional GCS bucket in `asia-south1` with 30-day lifecycle retention:
   ```bash
   gsutil mb -l asia-south1 gs://<YOUR_PROJECT_ID>-firestore-backups
   ```
2. Schedule daily automated exports:
   ```bash
   gcloud firestore backups schedules create \
     --database='(default)' \
     --recurrence=daily \
     --retention=30d
   ```
   Or export to GCS via Cloud Scheduler + `gcloud firestore export gs://<YOUR_PROJECT_ID>-firestore-backups`.
3. **Restore procedure**:
   ```bash
   gcloud firestore import gs://<YOUR_PROJECT_ID>-firestore-backups/<EXPORT_PREFIX>
   ```
   Verify `users` custom claims remain intact in Firebase Auth before resuming traffic.
