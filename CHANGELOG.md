# Changelog

All notable changes to Kidsit AI. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning follows [SemVer](https://semver.org/).

Each App Store version maps to `MARKETING_VERSION` in `ios/App/App.xcodeproj/project.pbxproj`; `CURRENT_PROJECT_VERSION` is the iOS build number (bumped on every TestFlight upload, even within the same version).

---

## [Unreleased]

---

## [1.0.23] — 2027-01-02

iOS **1.0.23 (25)**. Android **1.0.23 (28)**. Paste-ready notes: `docs/release-notes-1.0.23.md`. Play reads `release-notes/play/he-IL.txt` and `release-notes/play/en-US.txt`.

### Changed
- **Remote questionnaire (PR #35).** The app loads questionnaire v2 from kidsit.ai, so the questionnaire can update without an app-store release. The bundled copy remains the offline fallback.
- **New questionnaire questions.** Frustration, independence, and an optional section about parenting.

---

## [1.0.22] — 2026-12-17

iOS **1.0.22 (24)**. Android **1.0.22 (27)**.

### Changed
- **Funnel: `trial_started` / `subscription_started`.** Sent when a newly granted RevenueCat entitlement appears (PR #25). The entitlement's `periodType` decides trial vs paid.
- **Restores are not counted.** Restores, "already subscribed" updates, renewals, sandbox / TestFlight purchases and purchases older than the install baseline no longer send a purchase step. `purchase` stays only so a step left pending by an older build still flushes.
- **RevenueCat attribution attributes on iOS and Android.** `$mediaSource`, `$campaign`, `$adGroup`, `$creative` and `app_store_ct`, taken from the Play install referrer (Android) or a kidsit.ai Universal / App Link. `paywall_entry` is set when the paywall opens. No user ID and no PII.
- **Free for one child (PR #28).** Free now covers one child with unlimited guidance and full history, no account needed. The 3-answer limit, the "N free answers left" pill and the paywall after the first answer are gone. Premium adds more children and the daily/weekly summary. The paywall opens only for a Premium feature: adding a second child (`add_child`), the summary (`digest`, new funnel entry) or Settings (`settings`). The server keeps a daily fair-use cap (`FAIR_USE_DAILY_CAP`, default 50, RevenueCat attribute `guidance_daily`) and answers 429 over it, not the paywall.
- **Free-tier copy cleanup (PR #26).** The paywall and store text no longer claim a trial period. Store screenshot 05 must be re-rendered for the free-for-one-child copy.

---

## [1.0.21] — 2026-12-02

iOS **1.0.21 (23)**. Android **1.0.21 (26)**.

### Fixed
- **Second recording in a row was silent on iPhone (TestFlight build 22).** Every recording stopped all of the `getUserMedia` stream's tracks; WKWebView's second `getUserMedia()` call in the same app session then came back with a track that reports `live` but carries no real audio, so only the first recording of a launch ever worked. iOS now keeps one mic stream alive across recordings instead of stopping it in `stopRecording()`, and only releases it in `cancelRecording()` (called when the record screen itself unmounts). Android/web are unaffected and keep stopping tracks after every recording as before.
- **Recording broken on iPhone (TestFlight build 21).** The live waveform's Web Audio `AnalyserNode` (reading the same mic `MediaStream` as `MediaRecorder`) interfered with iOS WKWebView's audio session and silently broke recording. iOS now never creates that `AudioContext`/`AnalyserNode` at all; `getLevel()` returns `null` on iOS and `LiveWaveform` falls back to its old animation there. The web `MediaRecorder` path itself (mimeType, timeslice, blob) is unchanged on every platform, and Android/web keep the real level meter.

### Added
- **Live, voice-reactive recording waveform.** `LiveWaveform` now follows the real mic input level (RMS from a Web Audio `AnalyserNode`) instead of a fake sine animation, WhatsApp-style: bars stay low during silence and jump when speaking, with light smoothing. Recording itself is unchanged on both platforms (same web `MediaRecorder`, mimeType, timeslice and blob in `src/recorder.js`); the analyser only reads the same mic stream alongside it and is never connected to the speaker. Falls back to the previous animation if the `AnalyserNode` can't be created, so recording can't break because of this.

---

## [1.0.20] — 2026-12-02

iOS **1.0.20 (20)**. Android **1.0.20 (25)**.

### Internal
- **Funnel: `review_requested` step.** Fired via `markFunnel` right when the app asks the OS for an in-app rating (`InAppReview.requestReview()`), next to the existing `moment_rated` step. This records that we asked, not that Apple/Google actually showed a dialog or that the user acted on it. No price, paywall, or review-trigger logic changed.
- **Production env guard.** `vite.config.js` now fails a production build if `VITE_API_BASE`, `VITE_RC_IOS_KEY`, `VITE_RC_ANDROID_KEY`, or `VITE_RC_ENTITLEMENT_ID` is empty, instead of silently shipping a demo-mode build. iOS build 19 and Android versionCode 24 were built from a checkout missing `.env` and shipped with an empty API base and RevenueCat keys (demo fallback UI, broken purchases); superseded by build 20 / versionCode 25 built with the real `.env`.

---

## [1.0.19] — 2026-11-29

iOS **1.0.19 (18)**. Android **1.0.19 (23)**. App Store Connect closed the 1.0.18 train after approval, so the iPhone voice fix ships as 1.0.19.

### Added
- **"Restore" link on the Welcome screen** for returning subscribers who reinstalled. Replaces the old non-functional "Sign in" text. Tapping calls RevenueCat's `restorePurchases()`; if an active subscription is found, the app skips Onboarding + Paywall and drops straight into the home tab. Standard App Review pattern.

### Fixed
- **Voice on iPhone came back empty** ("We couldn't hear anything") on 1.0.18. The recorder now asks for a chunk every second (`MediaRecorder.start(1000)`), which iOS needs for an audio/mp4 file OpenAI can decode. The upload name always matches the real container. Needs a new native build.
- **Server safety net (web deploy only):** when `gpt-transcribe` returns an empty transcript, `/api/transcribe` retries once with `whisper-1`, so builds already installed recover without an update. `OPENAI_TRANSCRIBE_FALLBACK_MODEL=off` disables it. Each call logs model, file type, size and transcript length (never the text).
- **AI consent text** (en/he/es) now names `whisper-1` as the transcription backup, next to `gpt-transcribe` and `gpt-6-luna`. Consent is a boolean with no version, so people who already agreed are not asked again.

### Internal
- Welcome screen no longer advertises a sign-in flow that doesn't exist (Guideline 2.3.1 hygiene).
- **Auth logs.** An allowed request now logs one line: `entitled` or `used=n/limit` with `enforce=true|false`, or the fail-open reason (no secret, or RevenueCat unreachable). No user id. `AUTH_ENFORCE` is trimmed before it is read.
- **Auth fail-closed if the RevenueCat secret is missing.** When `AUTH_ENFORCE` is on and `RC_SECRET_KEY` is not set at runtime, `/api/guidance` and `/api/transcribe` return 403 (`not_entitled`, same body the app already handles). The log is `[auth] deny: RC_SECRET_KEY not set enforce=true`. If RevenueCat itself is unreachable, the request is still allowed. Log-only when enforcement is off.
- **Whisper-1 silence phrases are dropped.** If the fallback transcript is a known silence hallucination (exact match, after normalizing case, punctuation and whitespace; never a substring), `/api/transcribe` returns empty text and logs `filtered=silence-hallucination` (never the phrase). The primary model's text is not filtered.
- **A failed whisper-1 fallback no longer becomes a 500.** The request returns the original empty primary result (`{ "text": "" }`) and logs that the fallback failed.
- **RevenueCat lookups time out after 4 seconds.** A hang or abort fails open with `[auth] allow: fail-open, RevenueCat unreachable (timeout)`. The missing-key fail-closed path is unchanged.
- **The free-limit deny and log-only lines no longer include the user id.**

---

## [1.0.18] — 2026-11-19

iOS **1.0.18 (14)**. Android **1.0.18 (22)**. Paste-ready notes: `docs/release-notes-1.0.18.md`. Play reads `release-notes/play/he-IL.txt` and `release-notes/play/en-US.txt`.

### Added
- **Website links open the app.** A link from kidsit.ai (a blog post, or /app) opens the app directly. Universal Links on iOS, App Links on Android. A cold launch opens Home to start a moment. A link while the app is already open leaves the current screen in place.

### Internal
- **Link attribution.** The link's source feeds the existing funnel. No name, story, or device id.

---

## [1.0.17] — 2026-11-19

iOS **1.0.17 (13)**. Android **1.0.17 (21)**. The parent-facing changes since 1.0.14 are already listed under 1.0.16 and 1.0.15; they did not get their own store text. Paste-ready notes: `docs/release-notes-1.0.17.md`. Play reads `release-notes/play/he-IL.txt` and `release-notes/play/en-US.txt`.

### Internal
- **Funnel version.** Each funnel post sends the full store version, and `paywall_shown` names the screen that opened the paywall. No name, story, or device id.

---

## [1.0.16] — 2026-11-18

iOS **1.0.16 (12)**. Android **1.0.16 (20)**. 1.0.15 was already approved on the App Store, so these changes ship as 1.0.16.

### Changed
- **First child is added on Home.** New installs land on Home, not the empty Kids tab. A name and an age (same choices as the questionnaire: under 1, 1-12, 13 or older) are enough to start; the questionnaire is no longer opened automatically. This replaces the "Add a child" button that opened the Kids tab.
- **Questionnaire suggested after the first answer.** Home shows a dismissible card ("Get answers that fit Noa") once a child has a logged moment and no questionnaire answers. It opens that child's questionnaire and returns to Home. Dismissal is stored in `settings.intakePromptDismissed`.

---

## [1.0.15] — 2026-11-13

iOS **1.0.15 (11)**. Android **1.0.15 (19)**. Answers the App Review 2.1(a) rejection of 1.0.14 (10): "Microphone and typing on Home do nothing" on iPad.

### Fixed
- **Home with no child no longer looks dead.** The mic and "or type it out" are disabled until a child exists, and nothing said why. Home now shows a hint and an "Add a child" button that opens the Kids tab (`kids.addFirstHint`, en/he/es).
- **A tap on the hold-to-record mic** (guided flow) now shows the "hold the mic while you speak" message instead of cancelling silently.

---

## [1.0.14] — 2026-11-11

iOS **1.0.14 (10)**. Android **1.0.14 (18)**. Everything since 1.0.13 (`23d0d1f`). The free-answers limit is enforced by the server only once `AUTH_ENFORCE=true`; until then every answer stays free.

### Changed
- **First paywall moved.** Onboarding is now Welcome → Onboarding → AI consent → app. The paywall no longer appears before the app has shown anything; it opens once, after the first finished moment, and again when the free answers run out. It still opens from "Add another child" and Settings.
- **Free answers instead of an error.** The functions give each install `FREE_MOMENTS` answers (default 3) before a subscription is required, counted on the RevenueCat subscriber (`free_moments_used`). The answer carries `X-Free-Remaining`, the home screen shows what is left, and at zero the paywall opens before the parent records or types. A 403 from the server opens the paywall too, instead of showing "Guidance request failed (403)". Only takes effect with `AUTH_ENFORCE=true`.
- **Review prompt after the first "Helped".** Was three. It never shares a moment with the first paywall: when both are due the review waits for the next positive save.
- **Paywall "Maybe later"** no longer promises "1 kid free".

### Added
- **Anonymous funnel counts.** Eight steps (`onboarding_done` … `purchase`), each posted once per install to `https://kidsit.ai/api/funnel` with platform, language, major.minor version and install source. No RevenueCat id, no device id, no child data. Installs that onboarded on an earlier version report nothing. `VITE_FUNNEL_URL=off` disables it. See `docs/store-privacy-labels.md` (1.0.14 answers) and the privacy policy on kidsit.ai (updated 11 Nov 2026).
- **Android install attribution.** A small native plugin reads the Play install referrer once; the `utm_*` values go to RevenueCat as `$mediaSource`, `$campaign`, `$adGroup`, `$creative`. Click ids are dropped.
- **OpenAI models.** Guidance now uses `gpt-6-luna` (`reasoning_effort: none`) instead of `gpt-4o-mini`, which shuts down on 14 January 2027. Transcription now uses `gpt-transcribe` instead of `whisper-1`, which shuts down on 26 February 2027. Both IDs can be overridden with env vars (`OPENAI_GUIDANCE_MODEL`, `OPENAI_TRANSCRIBE_MODEL`) without changing the function code again.

### Changed (store)
- AI consent text names the current models (`gpt-transcribe`, `gpt-6-luna`).
- Store listing copy, reviewer notes and screenshot 05 describe the 3-free-answers model. Paste-ready notes: `docs/release-notes-1.0.14.md`.

---

## [1.0.13] — 2026-11-02

iOS **1.0.13 (9)**. Android **1.0.13 (17)**. Android's previous store version was 1.0.11 (16), so the Play build also carries the 1.0.12 changes already listed below. This entry is only what landed after iOS 1.0.12 (`45dd015`).

### Added
- **On-device summary.** Each child gets a weekly or daily digest built on the device from the moments already stored there. It counts situation types and which approaches helped or did not. There is no model call on this path.
- **Optional reminder.** A local notification can point at that summary. The text is a fixed template and does not include a child's name.
- **Optional anonymous insights.** Off until the parent turns it on, and each send still has to be confirmed from a preview. Native apps only. The post goes to `https://kidsit.ai/api/insights` with no auth header, no cookies, and no RevenueCat id. The parent can include situation counts, approach counts, a 1–5 rating, and a short note. The note is scrubbed of names, emails, phones, ID numbers, links, and dates before send. Stories, guidance text, age, gender, and profile notes are not in the payload.

### Changed
- **Guidance request.** A request now carries only the open child's profile and up to eight of that child's recent moments. Other children's names, profiles, and history are not sent. The server drops them again if an older client still posts them. The consent copy matches that.
- **Insights stay off the web.** The summary still opens in the browser, but the share controls are hidden and the send path never posts.
- **Name scrubbing follows the note's language.** English and Spanish use their own placeholder. Hebrew keeps attached prefixes on the Hebrew placeholder.
- **Insights app version.** The anonymous payload's `app_version` is the installed version at major.minor. On the phone that is `App.getInfo().version`. In the browser it is the store version injected at build time. It is not the `package.json` version.

---

## [1.0.12] — 2026-10-20

iOS **1.0.12 (8)**.

### Added
- **Hebrew.** The in-app UI, the iOS microphone permission and display name, and the native language list (`he`) are localized for Hebrew.

### Changed
- **Review prompt.** The App Store review sheet is requested only after the third moment marked as helped or really helped, and only in the native app. Closing with no rating does not count. A didn't-help rating does not count and does not reset the total. One request per install.
- **Paywall copy.** English and Hebrew list only what the app does: Premium for unlimited children, each with their own profile; earlier moments (including what didn't help) used in the next answer; moments stored on this device and not used to train models. One child stays free with no time limit. The 7-day free trial is unchanged.
- **Support email.** Store contact is `omer+support@kidsit.ai`.
- **Google Play subscription wording.** Cancel, restore, and "no subscription found" copy on Android names Google Play (Payments & subscriptions) instead of Apple ID.

---

## [1.0.0] — 2026-05-16

First public release. Submitted to App Store Review on 2026-05-16. iOS build **1.0 (2)**.

### Added — core experience

- **Press-and-hold microphone** records the parent's story in their own words.
- **Voice transcription** via OpenAI Whisper, proxied through Netlify Functions.
- **Structured AI guidance** via OpenAI `gpt-4o-mini`, returning four sections:
  - **What happened** — judgment-free recap in the parent's register
  - **Why it happened** — developmental + emotional read with a kinder second interpretation
  - **What to try next time** — three specific actions, each with the exact sentence to say
  - **Tonight, before bed** — one warm reconnection line
- **Type-it-out fallback** for when voice isn't ideal.
- **Smart prompt context**: past moments scored by recency (0–40) + Jaccard keyword overlap with current story (0–30) + feedback signal (0–30, with "didn't help" weighted heaviest). Top 5 fed back chronologically into every new prompt with explicit "this helped" / "this didn't help" annotations.

### Added — per-kid memory

- **Per-child profiles**: each kid has their own name, age, color, and full moment history.
- **"Did it work?" feedback**: 4-way rating (got worse / about the same / helped / really helped) plus optional note, captured after every response and persisted to history. Drives the smart prompt context scoring.
- **Inline feedback in History detail**: tap any past moment in the History tab to expand the full AI guidance, set or change the rating retroactively, and read the saved note.
- **Adaptive kid selector** on Home: numbered "1" badge above the picker, contextual headline ("What happened with *Maya*?"), pill cards for 1–2 kids, horizontal-scroll avatar row with "+ Add" affordance for 3+.

### Added — subscriptions

- **Free tier** (no time limit): 1 kid, all features.
- **Kidsit AI Premium Monthly** — $9.99/month, **7-day free trial** for new subscribers.
- **Kidsit AI Premium Yearly** — $59.99/year, **7-day free trial** for new subscribers.
- StoreKit 2 IAP via RevenueCat.
- **Apple's introductory offer** powers the trial — no localStorage timer, no app-managed countdown. Apple enforces "one trial per Apple ID per subscription group."
- **Hide-but-keep**: locked kids' history is preserved on-device when subscription lapses; reappears instantly on resubscribe.
- **Restore Purchase** in the paywall footer and on the Subscription screen.
- **Subscription management** accessible from Settings → Subscription.
- **Auto-renewal disclosure** in paywall footer per App Store guideline 3.1.2(a).

### Added — surrounding UX

- **Welcome → Onboarding → Paywall → app** first-launch flow with skippable paywall ("Maybe later — try with 1 kid free").
- **Two flow styles**: guided (one question at a time, default) and dense (single page).
- **Three themes**: warm cream, clinical blue, dusk navy.
- **Settings**: theme, flow, clear data, About & disclaimer card, subscription row contextual to entitlement state.
- **Clinical disclaimer** copy on Welcome screen and in Settings → About — explicitly "not medical or psychological service."

### Added — iOS native

- iPhone-only build (`TARGETED_DEVICE_FAMILY = 1`), bundle ID `ai.kidsit.app`.
- Branded app icon (15 sizes, all opaque, no alpha — passes Apple's marketing-icon check).
- Branded splash screen with dark navy background sampled from the artwork to eliminate the boot transition flash.
- Capacitor keyboard plugin: `resize: "none"` + `setScroll({ isDisabled: true })` so the keyboard never pushes the top bar above the safe area; `setAccessoryBarVisible({ isVisible: true })` for the Done button.
- Capacitor splash plugin: `launchAutoHide: false`, hidden manually from JS after React mounts.
- Long-press magnifier suppressed on all buttons (`-webkit-touch-callout: none`, `-webkit-user-select: none`).
- Encryption compliance pre-declared via `ITSAppUsesNonExemptEncryption=false` so future uploads skip the Missing Compliance modal.
- Top/bottom safe-area padding hardened (`max(96px, env(safe-area-inset-top, 0px) + 36px)` for the top bar, `max(56px, env(safe-area-inset-bottom, 0px) + 22px)` for the tab bar).

### Added — privacy & security

- **OpenAI API key off-device.** Lives only as a Netlify environment variable; the iOS binary contains no third-party credentials. All OpenAI calls go through the proxy at `https://kidsai-app.netlify.app/api/{guidance,transcribe}`.
- All child profiles, story text, and history stored locally in `localStorage`. No server-side persistence.
- HTTPS-only networking (ATS strict).
- App Privacy nutrition label declares: User Content (Audio Data, Other User Content) + Purchases — all "App Functionality, Not Linked to User, Not Used for Tracking."

### Added — marketing

- Privacy Policy hosted at https://kidsit.ai/privacy.
- Terms of Service hosted at https://kidsit.ai/terms.
- 5 composed marketing screenshots, exported at every ASC iPhone device size (6.9", 6.5", 6.3", 6.1") via headless Chromium (`marketing/render.mjs`).
- Product Hunt + Twitter + LinkedIn launch copy in `marketing/LAUNCH.md`.
- Paste-ready App Store Connect copy in `marketing/APP_STORE.md` (description, keywords, age rating answers, IAP review notes).

### Tech stack

| Layer | Tech |
| ----- | ---- |
| UI | React 18 + Vite |
| Native shell | Capacitor 8 (iOS only) |
| Plugins | `@revenuecat/purchases-capacitor`, `@capacitor/keyboard`, `@capacitor/splash-screen` |
| AI | OpenAI `gpt-4o-mini` (responses), `whisper-1` (transcription) — proxied via Netlify Functions |
| Subscriptions | RevenueCat + Apple StoreKit 2 |
| Storage | `localStorage` for settings, kids, history |
| Hosting | kidsit.ai (marketing/legal), kidsai-app.netlify.app (API proxy) |

---

## Version conventions

- **MAJOR** (`2.0.0`) — breaking changes to the local-storage schema, kid profile format, or stored history. Existing user data needs a migration.
- **MINOR** (`1.1.0`) — new features (a new tab, a new theme, a new flow style, deeper guidance).
- **PATCH** (`1.0.1`) — bug fixes, copy tweaks, UI polish. No data-format changes. Most weekly cadence.

Build numbers (`CURRENT_PROJECT_VERSION`) bump on every TestFlight upload regardless of marketing version. So `1.0.0` could have multiple builds (`1.0(1)`, `1.0(2)`, …) while iterating before App Store approval.
