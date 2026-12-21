# Mobile App Store Submission Checklist

Checklist for submitting Ajosave to the Apple App Store and Google Play Store.

---

## Pre-Build

- [ ] `capacitor.config.ts` — validated against the [Capacitor Configuration Validation](#capacitor-configuration-validation) section below
- [ ] `next.config.mjs` — add `output: 'export'` and `trailingSlash: true` for static export
- [ ] Run `npm run build` and verify the `out/` directory is generated
- [ ] Run `npx cap sync` to copy web assets and plugins to native projects
- [ ] App icons generated (1024×1024 PNG, no alpha) — place in `public/icons/`
- [ ] Splash screens generated for all required sizes
- [ ] Privacy Policy URL ready (required by both stores) — must be publicly reachable, linked from the app and both store listings
- [ ] Terms of Service URL ready
- [ ] Account deletion URL / in-app deletion flow ready (required by Apple since 2022 and Google Play Data Safety)
- [ ] Financial services disclosure text reviewed by legal (see [Financial Services Disclosures](#financial-services-disclosures))

---

## Capacitor Configuration Validation

Review `capacitor.config.ts` before every store submission and confirm each item:

- [ ] `appId` is `app.ajosave` and matches the iOS Bundle ID and Android `applicationId`
- [ ] `appName` is `Ajosave` (matches store listing name)
- [ ] `webDir` is `out` and matches the static export directory from `next.config.mjs`
- [ ] `server.url` is **not set** in production (only used for live-reload during development)
- [ ] `server.cleartext` is **not enabled** in production (Android blocks cleartext by default; do not add `android:usesCleartextTraffic="true"`)
- [ ] `server.allowNavigation` contains only trusted Ajosave domains (no wildcards)
- [ ] `android.allowMixedContent` is `false` (or omitted) — no HTTP content loaded over HTTPS
- [ ] `ios.contentInset` / `ios.scheme` set as intended; `ios.limitsNavigationsToAppBoundDomains` reviewed if using App Bound Domains
- [ ] `plugins.PushNotifications` configured (`presentationOptions` for iOS foreground alerts) and APNs/FCM credentials wired up
- [ ] `plugins.SplashScreen` settings match generated splash assets
- [ ] No secrets, API keys, or signing material are present in `capacitor.config.ts` or committed native config files
- [ ] `npx cap sync` run after any config change and native projects re-verified

---

## iOS (App Store)

### Setup
- [ ] Xcode 15+ installed on macOS
- [ ] Apple Developer account enrolled ($99/year)
- [ ] Bundle ID registered in Apple Developer portal: `app.ajosave`
- [ ] App record created in App Store Connect

### Certificates & Provisioning
- [ ] Distribution certificate created and installed
- [ ] App Store provisioning profile created and downloaded
- [ ] Push Notifications capability enabled in Xcode (for APNs)
- [ ] APNs key (.p8) uploaded to Firebase / your push provider

### Build
- [ ] `npx cap open ios` — opens Xcode
- [ ] Set signing team and provisioning profile in Xcode
- [ ] Increment build number (`CFBundleVersion`) for each submission
- [ ] Archive build: **Product → Archive**
- [ ] Validate archive in Xcode Organizer
- [ ] Upload to App Store Connect via Xcode Organizer

### App Store Connect
- [ ] App name, subtitle, description filled in
- [ ] Keywords set (max 100 chars)
- [ ] Screenshots uploaded for iPhone 6.7", 6.5", iPad Pro 12.9" (if supporting iPad)
- [ ] App preview video (optional)
- [ ] Age rating questionnaire completed (fintech apps typically rate 4+ or 12+; answer gambling/contest questions accurately — savings challenges and leaderboards may trigger questions)
- [ ] Category: Finance (primary); secondary category optional
- [ ] App Privacy (privacy nutrition labels) completed — see [iOS Privacy Nutrition Labels](#ios-privacy-nutrition-labels) below
- [ ] Financial services disclosure text included in description and review notes — see [Financial Services Disclosures](#financial-services-disclosures)
- [ ] Export compliance answered (encryption usage — standard HTTPS only unless custom crypto is used)
- [ ] Review notes added (test account credentials if login required; explain any demo/seed data)
- [ ] Submit for review

### iOS Privacy Nutrition Labels

Complete the App Privacy section in App Store Connect for each data type below. For every type, state whether it is **linked to the user**, whether it is **used for tracking**, and the **purposes**.

| Data type | Collected | Linked to user | Used for tracking | Purposes |
| --- | --- | --- | --- | --- |
| Contact Info — Email address | Yes | Yes | No | App Functionality, Account management |
| Contact Info — Name | Yes | Yes | No | App Functionality |
| Financial Info — Payment info | Yes (if payments enabled) | Yes | No | App Functionality |
| Financial Info — Other financial info (savings goals, balances) | Yes | Yes | No | App Functionality |
| User Content — Other user content (savings challenge entries) | Yes | Yes | No | App Functionality |
| Identifiers — User ID | Yes | Yes | No | App Functionality, Analytics |
| Usage Data — Product interaction | Yes | Yes | No | Analytics, App Functionality |
| Diagnostics — Crash data, performance data | Yes | No | No | Analytics (Sentry) |
| Device ID (push token) | Yes | Yes | No | App Functionality (notifications) |

- [ ] Confirm no data is used for **tracking** across other companies' apps/websites (if any is, App Tracking Transparency prompt is required)
- [ ] Confirm the table matches what is actually sent to third parties (Sentry, Firebase/APNs/FCM, payment processor)
- [ ] Privacy Policy URL entered in App Store Connect matches the in-app link
- [ ] Re-check labels whenever a new SDK or analytics event is added

---

## Android (Google Play)

### Setup
- [ ] Android Studio installed
- [ ] Google Play Developer account enrolled ($25 one-time)
- [ ] App created in Google Play Console: `app.ajosave`

### Signing
- [ ] Keystore file generated and stored securely (never commit to git)
- [ ] `android/app/build.gradle` configured with signing config
- [ ] FCM (Firebase Cloud Messaging) configured for push notifications
- [ ] `google-services.json` placed in `android/app/`

### Build
- [ ] `npx cap open android` — opens Android Studio
- [ ] Increment `versionCode` in `android/app/build.gradle` for each release
- [ ] Build signed AAB: **Build → Generate Signed Bundle/APK → Android App Bundle**
- [ ] Test AAB on physical device or emulator

### Google Play Console
- [ ] App name, short description, full description filled in
- [ ] Screenshots uploaded (phone, 7" tablet, 10" tablet)
- [ ] Feature graphic (1024×500 PNG)
- [ ] App icon (512×512 PNG)
- [ ] Content rating questionnaire completed (IARC) — answer finance/gambling/contest questions accurately for savings challenges
- [ ] Category: Finance
- [ ] Data safety form completed — see [Android Data Safety Form](#android-data-safety-form) below
- [ ] Financial services disclosure text included in description — see [Financial Services Disclosures](#financial-services-disclosures)
- [ ] Target audience and content settings configured (not primarily child-directed)
- [ ] Release to Internal Testing track first, then promote to Production
- [ ] Submit for review

### Android Data Safety Form

Complete the Data Safety section in Google Play Console. For each data type, declare **collected**, **shared**, and whether it is **optional** or **required**.

| Data type | Collected | Shared | Optional/Required | Purpose |
| --- | --- | --- | --- | --- |
| Personal info — Email address | Yes | No | Required | Account management, App functionality |
| Personal info — Name | Yes | No | Required | App functionality |
| Financial info — Purchase history / payment info | Yes (if payments enabled) | Yes (payment processor) | Required | App functionality |
| Financial info — Other financial info (savings goals, balances) | Yes | No | Required | App functionality |
| App activity — Other user-generated content | Yes | No | Required | App functionality |
| App info and performance — Crash logs, diagnostics | Yes | Yes (Sentry) | Required | Analytics |
| Device or other IDs | Yes | Yes (Firebase/FCM) | Required | App functionality (notifications) |

- [ ] Security practices: data is **encrypted in transit** (HTTPS/TLS) — checked
- [ ] Security practices: users can **request that data be deleted** — checked, with deletion URL / in-app flow
- [ ] Security practices: data is **not** shared with third parties beyond the processors listed above
- [ ] Confirm the form matches the iOS privacy labels and the Privacy Policy
- [ ] Re-check the form whenever a new SDK or analytics event is added

---

## Financial Services Disclosures

> **Status: DRAFT — pending legal review.** Do not submit to either store until legal has signed off on this text.

Suggested disclosure text for the store description and review notes:

> Ajosave is a personal savings and savings-challenge tool. Ajosave is **not a bank**, does not hold deposits, and is not a licensed financial institution. Funds are not insured by the FDIC or any equivalent deposit insurance scheme. Ajosave does not provide financial, investment, tax, or legal advice. Savings challenges are voluntary and do not guarantee any financial outcome. Payment processing, where offered, is handled by a third-party payment processor.

- [ ] Legal review of the disclosure text completed and signed off
- [ ] Disclosure text added to App Store description and Google Play full description
- [ ] Disclosure text added to App Store Connect review notes and Google Play review notes
- [ ] Disclosure text consistent with Privacy Policy and Terms of Service
- [ ] Confirm whether local regulations (e.g. money-transmitter, consumer-credit, or savings-app rules) require additional disclosures in target markets

---

## Post-Submission

- [ ] Monitor crash reports (Sentry is already integrated)
- [ ] Respond to store review feedback within 24h
- [ ] Re-verify privacy labels / Data Safety form after any post-release SDK change
- [ ] Tag the release in git: `git tag v1.0.0-mobile`
- [ ] Update `CHANGELOG.md` with mobile release entry
