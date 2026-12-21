# QuickDrop

**Your personal information bridge across devices.**

QuickDrop moves text, links, code snippets and files between your phone and your computers. It also shows your WhatsApp messages as they notify your Android phone, and lets you reply to them from any of your devices. One React codebase runs as:

| Target | Shell | Output |
| --- | --- | --- |
| Android | Capacitor 8 + Kotlin | `QuickDrop.apk` |
| Windows | Tauri 2 (Rust) | NSIS `QuickDrop_x.y.z_x64-setup.exe` and `.msi` |
| macOS | Tauri 2 | `.dmg` / `.app` (Apple Silicon and Intel) |
| Linux | Tauri 2 | `.AppImage`, `.deb`, `.rpm` |
| Browser | PWA (vite-plugin-pwa) | Static site for Cloudflare Pages |

All targets use the same Supabase project (Auth, Postgres, Storage, Realtime and Edge Functions). Every device signed in to the same account therefore sees the same inbox.

---

## Contents

1. [Architecture](#architecture)
2. [Backend setup (Supabase)](#backend-setup-supabase)
3. [Local development](#local-development)
4. [Building every target](#building-every-target)
5. [CI/CD (GitHub Actions)](#cicd-github-actions)
6. [Testing](#testing)
7. [Security model](#security-model)
8. [Limitations and honest caveats](#limitations-and-honest-caveats)

---

## Architecture

```
src/
  app/            Router, shell (sidebar / bottom nav), bootstrap (auth, sync, outbox, native listeners)
  adapters/       Platform adapters: web · capacitor · tauri  (Notification, Clipboard, FilePicker,
                  Device, Share, LocalStorage, QR scanner) behind one interface
  services/       Supabase API, transfers, outbox, realtime sync, storage, pairing, WhatsApp, devices
  features/       authentication, inbox, file-transfer, universal-capture, clipboard, whatsapp-sync,
                  storage-manager, devices, qr-pairing, settings
  components/     Shared UI (shadcn-style primitives in components/ui)
  lib/            Pure helpers (hashing, file types, storage thresholds, Click-to-Chat URLs, Dexie DB)
android/          Capacitor project + Kotlin: share receiver, NotificationListenerService,
                  WorkManager sync worker, QuickDropNative plugin
src-tauri/        Tauri 2 desktop shell (Rust)
supabase/
  migrations/     Versioned SQL: schema, RLS, storage bucket + policies, quota functions, pairing
  functions/      Edge Functions (Deno): upload-authorize, upload-complete, storage-usage,
                  cleanup-files, pairing-create/redeem/confirm, device-revoke
tests/            unit (Vitest + RTL), e2e (Playwright), integration (live Supabase security tests)
```

The Android and desktop apps are not separate copies of the frontend. Code that depends on the platform sits behind `src/adapters`, and `src/adapters/index.ts` picks the right implementation at runtime.

### How a file transfer works

1. The client hashes the file (SHA-256) and adds a job to the local **outbox** (Dexie/IndexedDB). The status is `pending`.
2. `upload-authorize` (Edge Function) checks the MIME type and size. It then calls `qd_reserve_upload`, which takes a per-user advisory lock. This checks **actual Storage usage plus active reservations** against your quota, then creates the transfer row (`uploading`) and a short-lived reservation.
3. The client uploads straight to the private `quickdrop-files` bucket at `user_id/transfer_id/filename` and shows progress. The Storage INSERT policy **rejects any object without a matching active reservation**, so the quota cannot be bypassed.
4. `upload-complete` checks that the object really exists, then marks the transfer `completed`. A transfer is never shown as completed before then. Any failure marks it `failed` and the client offers **Retry**.
5. Realtime pushes the row to your other devices. When a device reconnects, it re-fetches to catch up, and duplicate events are dropped by id.

---

## Backend setup (Supabase)

> I could not do these steps for you: they need your Supabase account. Nothing has been deployed.

1. Create a free project at <https://supabase.com/dashboard>.
2. Install the CLI (or use `npx supabase`), then link and push:

   ```powershell
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push --remote
   npx supabase functions deploy
   ```

   `db push` applies everything in `supabase/migrations`: tables, RLS, the private bucket, Storage policies, quota functions, pairing functions and the Realtime publication.
   Edge Functions automatically get `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. **The service-role key only ever lives there.**
3. **Auth → URL Configuration:**
   - Site URL: your PWA URL (for example `https://quickdrop.pages.dev`).
   - Redirect URLs: add `https://<your-pwa>/**`, `http://localhost:5173/**` and `http://localhost:4173/**`.
   - Email confirmation stays **on** (the default). Verification and password-reset emails link to the PWA. The native apps use `VITE_PUBLIC_APP_URL` for those links.
4. Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Project Settings → API). These two values are public by design.

If the app starts without these variables, it shows a **Setup required** screen instead of failing silently.

### WhatsApp replies from other devices (Firebase, free)

Replying to WhatsApp from your laptop needs a way to wake the phone. QuickDrop uses a Firebase Cloud Messaging data message that carries only the reply's id. Without Firebase, replies typed on another device wait until QuickDrop or its notification listener next starts on the phone; replies typed on the phone itself always work.

1. At <https://console.firebase.google.com> create a project (Analytics not needed) and add an **Android app** with package name `com.quickdrop.app`.
2. Download `google-services.json` and put it in `android/app/` (it is gitignored). For CI builds, add it base64-encoded as the repository secret `GOOGLE_SERVICES_JSON`.
3. Project settings → **Service accounts** → *Generate new private key*. Store the downloaded JSON as a Supabase function secret, then delete the file:

   ```powershell
   npx supabase secrets set --env-file firebase.env
   ```

   where `firebase.env` contains one line: `FIREBASE_SERVICE_ACCOUNT=<the whole JSON on one line>`. This key stays on Supabase; it is never in the app or in GitHub.

### Free-tier notes

- **Storage:** the default quota is 1 GB and is configurable per user on the *Storage* overview page (Quota settings, stored in `storage_settings`). The 50 MB per-file limit is enforced by the bucket and by `upload-authorize`.
- **Pausing:** free projects pause after about 7 days of inactivity. Restore the project from the dashboard when that happens.
- **Backups:** the Free plan has **no automatic backups**. Use *Download before deletion*, or export your data if it matters.
- **Limits:** egress, Realtime connections and Edge Function invocations have monthly caps. QuickDrop uses signed URLs and on-demand previews to keep egress low.

---

## Local development

Requirements:
- Node.js **26 LTS** (22.16+ works for development; some packages warn below 22.22).
- npm 11.
- For Android: JDK 21 and the Android SDK (platform 36).
- For desktop on Windows: Rust stable with the **MSVC** toolchain and Visual Studio Build Tools ("Desktop development with C++"). On macOS: Xcode CLT. On Linux: the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```powershell
npm ci
npm run dev          # http://localhost:5173
npm run typecheck
npm test
```

---

## Building every target

### Web / PWA

```powershell
npm run build        # → dist/  (service worker + manifest included)
npm run preview
```

Deploy with `npx wrangler pages deploy dist --project-name quickdrop`, or use the `deploy-pwa` workflow. `public/_redirects` and `public/_headers` configure Cloudflare Pages. No custom domain is needed; `*.pages.dev` works.

### Android APK

```powershell
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug          # macOS/Linux: ./gradlew assembleDebug
```

Output: `android/app/build/outputs/apk/debug/app-debug.apk`. Install it with `adb install -r app-debug.apk`, or copy it to the phone and allow "Install unknown apps".

**Release build:** create a keystore and an `android/keystore.properties` file (gitignored) with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Then run `.\gradlew.bat assembleRelease`. Without a keystore, release builds are not signed with a release key.

### Desktop (Tauri)

```powershell
npm run desktop:dev
npm run desktop:build
```

Installers are written to `src-tauri/target/release/bundle/`. Each OS can only build its own installers, so use the `release` workflow to get all of them.

**Signing:** the installers are **unsigned**. Windows SmartScreen will warn ("More info → Run anyway"). On macOS, right-click → Open, or run `xattr -dr com.apple.quarantine /Applications/QuickDrop.app`. Code signing and notarization are not configured.

---

## CI/CD (GitHub Actions)

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push / PR | typecheck, unit tests, PWA build, Playwright, Android unit tests + debug APK, `cargo check`, `deno check` of the Edge Functions |
| `release.yml` | tag `v*` or manual | Tauri installers on windows/macos (arm + intel)/ubuntu runners, `QuickDrop.apk`; attached to a **draft** GitHub release |
| `deploy-pwa.yml` | push to main | Cloudflare Pages deploy (runs only when `vars.CLOUDFLARE_PAGES_PROJECT` is set) |
| `supabase-deploy.yml` | changes under `supabase/` | `db push` + `functions deploy` (runs only when `vars.SUPABASE_PROJECT_REF` is set) |

Repository **variables:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_PUBLIC_APP_URL`, `CLOUDFLARE_PAGES_PROJECT`, `SUPABASE_PROJECT_REF`.

Repository **secrets:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, and optionally `GOOGLE_SERVICES_JSON` (base64 of `android/app/google-services.json`, for reply push), `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

To cut a release, push a version tag (for example `git tag v0.1.0`, then `git push --tags`). Download the installers from the draft release.

---

## Testing

| Suite | Command | Needs |
| --- | --- | --- |
| Unit + component (Vitest, RTL, fake-indexeddb) | `npm test` | nothing |
| Kotlin unit tests (WhatsApp notification parser, capture modes, Reply action) | `cd android; .\gradlew.bat testDebugUnitTest` | JDK + SDK |
| E2E / PWA (Playwright, desktop Chrome + Pixel 7) | `npx playwright install chromium`, then `npm run test:e2e` | build env vars; live tests also need `QD_E2E_EMAIL`/`QD_E2E_PASSWORD` |
| Security integration (live Supabase) | `npm run test:integration` | see below |

**Security integration tests** (`tests/integration/security.test.ts`) run against your real project, using **only the anon key** and two confirmed test accounts. Set `QD_IT_SUPABASE_URL`, `QD_IT_ANON_KEY`, `QD_IT_A_EMAIL`, `QD_IT_A_PASSWORD`, `QD_IT_B_EMAIL` and `QD_IT_B_PASSWORD`. Add `QD_IT_SLOW=1` to also wait for QR-token expiry. The tests verify that:

- one user cannot read, change, delete or download another user's records or files;
- anonymous users and public URLs cannot reach private objects;
- clients cannot forge completed file rows or upload without a reservation;
- invalid MIME types and over-quota uploads are rejected server-side;
- QR tokens are single-use, bound to the account, stored only as a hash, and expire;
- a revoked device immediately loses database, Storage and refresh-token access.

`tests/unit/secrets.test.ts` checks that no service-role reference appears in `src/` or in the built bundle.

### Manual test checklist (real devices)

- [ ] Register → verify email → log in on phone and laptop.
- [ ] Send text phone → laptop and laptop → phone; both update without a refresh.
- [ ] Upload several files (desktop drag-and-drop, Android picker/camera); retry after turning on airplane mode mid-upload.
- [ ] Preview an image and a PDF; copy and download.
- [ ] Share a PDF from WhatsApp and a URL from Chrome to **QuickDrop** via the Android share sheet.
- [ ] Grant notification access → enable WhatsApp Sync → close QuickDrop → receive a WhatsApp message → the chat appears on the laptop within seconds.
- [ ] Reply to that chat from the laptop → the phone sends it through WhatsApp → the laptop shows "Sent to WhatsApp on your phone".
- [ ] Reply from the phone's QuickDrop → sent the same way.
- [ ] Phone offline → the reply waits ("Waiting for your phone") and goes out when the phone reconnects.
- [ ] A chat with no notification since the phone restarted → clear "not sent" message and an *Open in WhatsApp* fallback.
- [ ] Unlink the phone → capture and replies stop; pending replies show "the phone was unlinked".
- [ ] **New message** → WhatsApp opens with the text pre-filled; you press Send there.
- [ ] Pair the phone by scanning the laptop's QR code; revoke it from the laptop → the phone is signed out.
- [ ] Lower the quota on the Storage page to see the 80 % / 95 % banners and upload blocking; run duplicate cleanup and check that usage drops on both devices.

---

## Security model

- **RLS on every table.** Every policy goes through `qd_is_owner(user_id)`. That function also rejects JWTs whose session belongs to a **revoked device**, so revocation takes effect immediately and not just at token expiry.
- **Privileged operations run server-side.** Reservations, commits, usage, cleanup, pairing and revocation are `SECURITY DEFINER` functions that only `service_role` can execute, and only Edge Functions call them.
- **Private bucket.** Paths are scoped per user, downloads use temporary signed URLs, there are no UPDATE policies, and a database trigger blocks deleting a transfer row while its Storage object still exists. Cleanup deletes the objects first, then the rows, then recalculates usage.
- **Pairing tokens.** 32 random bytes, stored as a SHA-256 hash, about 2-minute expiry, consumed atomically (single use), redeemable only by the same authenticated account.
- **No secrets in the client.** The frontend contains only the public anon key.

---

## Limitations and honest caveats

- **WhatsApp capture is notification-based (Android only).** QuickDrop sees only what WhatsApp shows in its notifications: the conversation title, sender and text preview. It does **not** read WhatsApp's database, chat history or attachments. If the phone hides notification content (lock-screen privacy, a muted chat, grouped summaries), that content is not captured. Phone numbers are usually **not** included in notifications, so you map a conversation to a number yourself if you want one-tap replies.
- **WhatsApp replies use WhatsApp's own notification Reply action**, the mechanism smartwatches and Android Auto use. When you press Send in QuickDrop (on any device), your phone fills in that Reply and WhatsApp sends the message from your account. Limits: the phone must be on and online; it only works for chats that have notified the phone since the notification listener last started (for example after a reboot); text only; it cannot start new chats. QuickDrop shows "Sent to WhatsApp on your phone", never "delivered" or "read". A reply that was handed over but not confirmed is marked "couldn't confirm" and is **never resent automatically**, so a message is never sent twice.
- **New messages and attachments are a hand-off.** QuickDrop opens WhatsApp with Click-to-Chat (`wa.me`) and fills in the text, or uses the Android share sheet for files. **You** press Send. On desktop it opens WhatsApp Web/Desktop.
- **Clipboard:** QuickDrop never watches the clipboard in the background. It captures only when you press Save or Paste, or share to QuickDrop.
- **Background work:** WhatsApp previews are queued natively and uploaded by WorkManager even while QuickDrop is closed, using a per-device sync token (only its SHA-256 hash is stored; unlinking the phone deletes it). File uploads in the outbox resume when QuickDrop is opened again. They do not run while the app is fully closed.
- **PWA versus native:** browsers can't receive Android share intents (beyond the Web Share Target GET for text and links), can't read notifications and can't run background sync. Those features need the APK.
- **iOS:** the frontend is reusable, but WhatsApp notification capture is impossible on iOS.
- **No delete without you.** Nothing is deleted just because it is old. Expiry and retention settings are opt-in and shown clearly. WhatsApp preview retention purges only notification previews, never files.
- **Unsigned installers**, as described above.
