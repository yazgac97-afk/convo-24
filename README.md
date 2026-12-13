# Convo 24

Adaptive AI persona & social-intelligence engine for Android (Galaxy Z Fold cover and unfolded screens), in the Trading Technologies Autospreader look. Turkish and English throughout: switch with **TR / EN** in the top bar; replies can come in Turkish, English or **both** side by side, and all explanations follow the app language.

## Telefona kurmak / Install
Repo sayfasında **Releases** → en üstteki sürüm → `Convo24.apk` dosyasına dokun, indir, aç. Her sürüm aynı imzayla geldiği için eskisinin üstüne kurulur; verilerin korunur.

Open **Releases**, tap `Convo24.apk` on the newest release, download and open it.

İlk açılışta: **Ayarlar → AI providers** bölümüne kendi API anahtarını gir (Anthropic, OpenAI, Gemini ya da ağındaki yerel bir model), **Test**'e bas. Uygulamanın içinde gömülü anahtar yok.

## What is inside
| Module | What it does |
|---|---|
| **Personas** | Unlimited personas, each with its own encrypted memory, history and a 16-dimension communication model. Every trait is labelled **Observed** (visible in the material, with quotes) or **Hypothesis** (AI inference). Traits you edit by hand are never overwritten. |
| **Learning engine** | Paste WhatsApp / Instagram / SMS chats, pick TXT or JSON exports (WhatsApp Android & iOS, Instagram, Telegram), PDFs, screenshots (read by AI vision), written dialogue or your own observations. Sender mapping, chronological ordering, de-duplication, per-import and per-message deletion. |
| **Respond** | Up to 20 genuinely different replies across 13 approaches and 4 lengths, Ultra Human Mode, reply language TR / EN / match. Save, edit, reject (the twin learns from all three), turn into a flashcard or branch. |
| **Analysis** | Explicit content, interpretations and alternatives with uncertainty + evidence, themes, humour openings, shared interests, continuity, unanswered questions, misunderstandings, boundaries, follow-ups. Short / Medium / Long / XL. No attraction scores. |
| **Simulate** | Practice partner modelled on the persona: disagrees, teases, misunderstands, gets bored, ends the chat. Coaching on any of your messages, reply suggestions, voice input. |
| **Branches** | Interactive tree: for each reply, 8 plausible branches (enthusiastic, playful, intellectual, neutral, unexpected, brief, misunderstanding, disinterest). Answer each yourself and get coaching. |
| **My Twin** | Learns your style from saved / rejected / edited replies and your own messages; configurable style; on-device habit statistics; **Write Like Me, But Better**. |
| **Train** | FSRS spaced repetition (ts-fsrs) with 9 drills: recall, reconstruct, alternatives, timed 3–15 s, explain the technique, adapt to a new place, paraphrase, say it aloud, keep the conversation going. Semantic AI grading (offline estimate if no model), adaptive difficulty, retention and improvisation tracked separately. |
| **Phone integration** | Share a message or screenshots from WhatsApp/Instagram/gallery straight into Convo 24 (Android share sheet); **Send** a reply back out to WhatsApp; paste from clipboard; *I sent this* logs the exchange to the persona's history. |
| **Copilot** | On every screen; knows the module, persona, focused text and scenario. 12 one-tap commands, including flashcard, branch simulation and challenge scenarios. |

**Processing modes** — FAST (one quick call) · ADVANCED (memory retrieval + context + alternatives) · DEEP (Context → Alternatives ‖ Wit → Social ‖ Naturalness ‖ Language critics → Final Editor).
**Model routing** — separate provider + model for quick responses, deep analysis, persona simulation and memorisation assessment.

## Privacy
- Everything is stored on the phone in IndexedDB, encrypted with AES-256-GCM. The data key is wrapped by the **Android Keystore**; optional passphrase lock (PBKDF2-SHA256, 310k iterations).
- API keys are kept in the Android Keystore-backed store and sent only to the provider you choose.
- Optional anonymisation replaces names, phones, e-mails, links and handles before anything is sent to a model, and restores them in the answer.
- The app never reads messages, microphone, camera or accounts on its own. The microphone opens only when you tap a mic button (Android's own speech dialog).
- Encrypted backup export / restore; delete any memory, message, import, persona — or everything.

## Build
GitHub Actions (`.github/workflows/apk.yml`) builds and publishes a release on every push to `main`. The signing keystore is committed **encrypted** (`android/app/convo24.keystore.enc`, AES-256); the only secret is its password:

- `CONVO24_STORE_PASSWORD` — Settings → Secrets and variables → Actions → New repository secret

With that secret every build has the same signature, so updates install over each other. Without it the workflow publishes a *preview* APK signed with a temporary key. Each run writes its logs to the `ci-logs` branch.

Local: `npm ci && npm test` (unit + end-to-end), `npm run android:sync`, then build in Android Studio.

```
src/ai/providers.js   Anthropic / OpenAI / Gemini / local, SSE streaming, retries, usage
src/ai/agents.js      multi-agent orchestration, context compression, persona learning
src/ai/prompts.js     agent prompts and guardrails
src/store.js          encrypted storage, Keystore, passphrase, backups
src/parse.js          chat parsers, PDF text, anonymiser
src/retrieval.js      on-device BM25 retrieval (RAG)
src/views/*           modules
android/…/SecureStorePlugin.java, VoicePlugin.java
tests/                unit tests, provider mock, Playwright end-to-end run
```

Repo gizli tutulmalı: konuşma materyali kişiseldir.
