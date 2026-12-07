# NaijaVision Contribution Platform

A privacy-conscious application for NaijaVSR audio-visual speech collection. The prototype now defines a minimal account and payment handoff while keeping operational identity records separate from research data.

## Local use

Requirements: Node.js 22.13 or newer.

```powershell
npm install
npm run dev
```

Open the local address printed in the terminal. Camera and microphone access normally requires `localhost` or HTTPS.

## What the platform includes

- Granular adult consent and a separate NaijaSafeSpeech opt-in
- Automatically generated research ID and participant survey
- Study-information reading step and simplified three-part electronic consent
- Bank country, bank name, account name, and account number for approved compensation
- Camera and microphone calibration
- Face-landmark gating with a 720p minimum input check
- Mandatory microphone check for a live audio track with a minimum 8 kHz sample rate
- Mandatory lighting measurement with an accepted range of 25 to 240
- Canvas-based 256 x 128 mouth-only recording stream
- Prompt-by-prompt recording, replay, retake, skip, and acceptance
- 82 prompts across five languages, seven code-switch combinations, natural speech, numbers, names, and the optional NaijaSafeSpeech subset
- Six separately optional NaijaSafeSpeech prompts
- Language-based prompt assignment from the participant survey
- Resumable participant drafts with mandatory recalibration on return
- Participant review, submission, human validation, and compensation status
- Immediate private Supabase persistence after participant acceptance, with IndexedDB as a local fallback
- Duration-based preliminary quality status

## Data handling

The browser temporarily accesses the source camera frame only for local face-landmark analysis. The participant preview and MediaRecorder input come from a separate 256 x 128 canvas containing the detected mouth crop. Recording stays locked until mouth tracking, microphone quality, and lighting pass during the same seven-second calibration.

The bundled face-landmark model and WebAssembly runtime execute in the browser. Production field testing must still validate crop boundaries across devices, skin tones, facial hair, lighting, head coverings, assistive devices, and camera quality before recruitment.

Mouth-region video and voice remain potentially identifiable biometric data. Do not describe the output as anonymous.

## Pilot protocol

Before external recruitment:

1. Obtain institutional ethics approval and Nigerian data-protection review.
2. Finalize participant withdrawal, retention, access, licensing, and compensation policies.
3. Have linguists and native speakers validate phonetic, code-switching, and dialect prompt banks.
4. Add encryption, authenticated study roles, immutable audit logs, and controlled backups.
5. Validate audio/video synchronization and implement real image/audio quality measurements.
6. Run an internal pilot before targeting 50 to 100 external participants.

Current pilot target: 50 to 100 unique speakers, five core languages, 75 to 120 clips per speaker, 10 to 20 audio-video hours, at least 12 Nigerian states, and at least 20% manually verified. The stated target of 15,000 to 30,000 utterances requires either more than 100 speakers or more than 120 utterances per speaker, so recruitment and utterance targets must be reconciled before launch.

## Location data

The bundled Nigerian state and LGA options use the MIT-licensed
`temikeezy/nigeria-geojson-data` dataset. Review location names with local
study partners before field deployment.

## Supabase production setup

1. Create a Supabase project and install the Supabase CLI.
   Configure the email and SMS templates to deliver a one-time code compatible
   with `verifyOtp`.
2. Keep Supabase CAPTCHA protection disabled. Keep Confirm email enabled. Accounts activate automatically when Supabase confirms their email. Add the deployed /NaijaVision/dashboard URL to the Auth redirect allowlist.
3. Link the project and apply the migrations:

```powershell
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

4. Set Edge Function secrets:

```powershell
supabase secrets set PAYMENTS_PROVIDER_API_KEY=...
supabase secrets set PAYMENTS_PROVIDER_TOKENIZE_URL=...
supabase secrets set PAYMENTS_PROVIDER_PAYOUT_URL=...
supabase secrets set PAYMENTS_PROVIDER_NAME=...
supabase secrets set QC_WORKER_URL=...
supabase secrets set QC_WORKER_SECRET=...
supabase secrets set ALLOWED_ORIGIN=https://your-production-domain.example
```

5. Deploy the functions:

```powershell
supabase functions deploy tokenize-payout-account
supabase functions deploy process-payment
supabase functions deploy dispatch-quality-control
```

6. Seed the active consent, compensation policy, and prompt catalog:

```powershell
$env:SUPABASE_SERVICE_ROLE_KEY="..."
$env:PILOT_COMPENSATION_AMOUNT="..."
$env:PILOT_COMPENSATION_CURRENCY="NGN"
npm run supabase:seed
```

7. Assign the first administrator using the SQL editor. Subsequent assignments
should use the protected administrator interface:

```sql
insert into public.user_roles(user_id, role)
values ('AUTH_USER_UUID', 'admin')
on conflict do nothing;

update public.profiles
set role = 'admin'
where user_id = 'AUTH_USER_UUID';
```

After the first administrator signs in, open Dashboard, then **Admin workspace**.
The administrator can search for an existing participant by name or participant
ID, assign the reviewer or admin role, change a role, or return an account to the
participant role. There is no public role-request workflow. Role changes are
exclusive, audited, and protected against self-demotion and removal of the final
administrator.

The service-role key belongs only in the CLI, deployment secrets, and trusted
server environments. It must never be placed in a `NEXT_PUBLIC_` variable.

## Production architecture

- Supabase Auth verifies participant, reviewer, and administrator accounts.
- PostgreSQL stores consent versions, surveys, prompt assignments, metadata,
  workflow state, reviews, payments, withdrawals, risk flags, audit events,
  notifications, and dataset-release records.
- The private `raw-recordings` Storage bucket holds audio-video media.
- TUS uploads provide retry, progress, and resume behavior.
- Reviewers use short-lived signed URLs rather than public media URLs.
- Payment-provider tokenization prevents full bank account numbers from being
  stored in the research database.
- A separate quality-control worker receives signed media URLs and writes
  probe, synchronization, speech, framing, privacy, and duplicate results back
  to `recording_quality`.
- Only curated `release_items` may enter a public dataset release.

## Archive approved recordings

The archive command downloads recordings into participant, submission, and language folders. Each filename begins with the assigned prompt ID. NaijaSafeSpeech recordings are kept in their own folder. A `manifest.json` file records the original object path, checksum, transcript, and verified local path.

Full and partial archive commands also export linked profiles, complete survey responses (including demographics), consent responses, the accepted agreement wording/version, and submission withdrawal requests under `research-metadata/<snapshot>/`. `submission-links.json` and `by-submission/` map these records to the media. Shared survey/consent records are deduplicated in the table exports. Missing records or mismatched participant ownership stop the archive before cloud deletion. These are private research snapshots, not anonymised public-release metadata; source values reflect export time.

To add or refresh metadata for an existing archive, including media already removed from cloud storage, use the same server environment credentials:

```bash
npm run archive:metadata -- --output "C:\NaijaVision-Archive"
```

This uses submission IDs in the existing recording manifest and makes a new immutable snapshot. `research-metadata/LATEST.json` points to it. Refresh the combined backup ZIP after a metadata-only export. Recheck live consent/withdrawal status before a dataset release.

Set elevated Supabase credentials only in the current terminal. Never commit the secret key:

```powershell
$env:SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY="YOUR_SB_SECRET_KEY"
```

Download every administrator-approved submission without deleting cloud media:

```powershell
npm run archive:recordings -- --all-approved --output "C:\NaijaVision-Archive"
```

After verifying the archive and making a second backup, download, checksum, and remove the approved Storage objects:

```powershell
npm run archive:recordings -- --all-approved --output "C:\NaijaVision-Archive-Delete-Run" --delete-after-verify
```

Archive one approved submission by UUID:

```powershell
npm run archive:recordings -- --submission "SUBMISSION_UUID" --output "C:\NaijaVision-Archive-One" --delete-after-verify
```

Deletion is refused unless the submission has an administrator `approved_at` timestamp and its status is `payment_eligible`, `payment_processing`, or `paid`. Database recording rows remain available for audit and display `Archived locally` after the Storage object is removed.

## Approving and cleaning up accounts

Apply `supabase/migrations/202610220001_email_verified_access.sql` before deploying the updated UI. New accounts become active automatically after email confirmation. Existing verified pending accounts are activated by the migration; suspended and closed accounts stay blocked. Staff roles still require an administrator. Keep Supabase Confirm email enabled and allow the deployed dashboard URL in Auth redirect URLs. A frontend deployment alone does not apply this database migration.

The account cleanup tool preserves the five selected participant IDs configured in the script and every administrator account. Its default mode is read-only:

```powershell
$env:SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY="YOUR_SB_SECRET_KEY"
npm run accounts:cleanup
```

Read the complete preserve/delete plan. Only after confirming every row, execute it with:

```powershell
npm run accounts:cleanup -- --execute --confirm-delete-unlisted-accounts
```

Execution removes each deleted user's remaining `raw-recordings` objects before deleting the Auth user. The profile and dependent database rows are then removed by foreign-key cascades. The tool refuses to execute if any requested keep ID is missing and never deletes an administrator.

## Required external services

The repository implements the application, database, authorization, storage,
review, payment workflow, and provider adapters. A live deployment still needs:

- Supabase project credentials
- An email and/or SMS provider configured in Supabase Auth
- A supported payout provider with recipient tokenization and transfer APIs
- A quality-control worker capable of media probing and model inference
- A production domain and allowed CORS origin
- Final compensation amount, currency, and ethics-approved consent text
