# Tution X — Firebase to Supabase Data Migration Guide

This guide explains how to migrate existing Firebase Authentication accounts and Cloud Firestore records into Supabase without data loss.

## Important Password Migration Note
Firebase Authentication hashes passwords with project-specific modified `scrypt` parameters (`base64_signer_key`, `base64_salt_separator`, `rounds`, `mem_cost`) that are not directly transferable to standard Supabase Auth unless converted at Supabase project level.
- Tution X's migration script (`scripts/migrate_firebase_to_supabase.js`) creates matching Supabase Auth accounts (with deterministic UUIDs preserving every relational link) and sets `profiles.password_migration_required = true`.
- Migrated users sign in by clicking **Forgot password?** on `index.html`, receiving a Supabase password recovery email, and setting their password directly in the inline recovery form.

## Step 1: Export Existing Firebase Data (Non-Destructive)
1. Export Firebase Auth users:
   ```bash
   firebase auth:export firebase-export/auth_users.json --format=json --project tution-x-learning-app-2026
   ```
2. Export Firestore collections into `firebase-export/firestore_export.json` (object keyed by collection name: `users`, `classes`, `subjects`, `timetable`, `attendance`, `assignments`, `assignment_submissions`, `fee_records`, `payments`).

## Step 2: Dry-Run Validation
Run the migration script in dry-run mode before touching Supabase:
```bash
npm run migrate:firebase -- --input ./firebase-export --dry-run
```
Inspect the generated `migration-report.json`:
- Verify `counts.profilesImported`, `counts.classesImported`, `counts.attendanceImported`, `counts.feesImported`, etc.
- Check `warnings` for any duplicate emails or incomplete records.
- Inspect `uidMappings` mapping legacy Firebase string UIDs to valid deterministic PostgreSQL UUIDv4 strings.

## Step 3: Execute Import into Supabase
Ensure `.env` has `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` and SQL migrations `001`, `002`, `003` have already been applied, then run:
```bash
npm run migrate:firebase -- --input ./firebase-export
```

## Step 4: Migrate Storage Objects
Download private objects from Firebase Storage bucket `assignments/`, `materials/`, and `recorded_lessons/`, then upload them into the matching private Supabase buckets (`study-materials`, `recorded-lessons`, `assignments-teacher`, `assignment-submissions`) using the mapped `{class_id}/...` paths and `student_uid` folder names matching `uidMappings`.

## Step 5: Verify Before Cutover
- Confirm row counts in Supabase Table Editor match `migration-report.json`.
- Test sign-in after password recovery on at least one Teacher and one Student account before decommissioning your legacy Firebase project.
