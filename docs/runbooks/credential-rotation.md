# Runbook: Provider Credential Rotation

Every provider credential in SkoraCare lives **only in the backend environment**. The
mobile application holds no provider key — its release artifacts must never contain one
(enforced by the CI secret scan). Replacing a credential is a **config change + restart**,
never a code change and never a client release.

## Inventory

| Credential | Feature | Where it lives | Enabled when |
|---|---|---|---|
| `AUTH_SECRET` | Session signing, at-rest encryption key derivation (HKDF) | backend env only | always |
| `SECRETS_ENCRYPTION_KEY` | Optional dedicated at-rest encryption key | backend env only | optional (HKDF fallback) |
| `EXPO_PUSH_ACCESS_TOKEN` | Native push notifications | backend env only | `NATIVE_PUSH_ENABLED` (default on) |
| `OLAMAPS_CLIENT_ID` / `OLAMAPS_CLIENT_SECRET` (preferred) or `OLAMAPS_API_KEY` | Routing proxy (`/api/route/v1/directions`) | backend env only | when set |
| `AI_TTS_PROVIDER_KEY` | Voice briefings (`POST /api/mobile/ai/tts`) | backend env only | `AI_TTS_ENABLED=1` |
| `OPENAI_API_KEY` | Ambient AI clinical scribe | backend env only | when set |

Client-visible configuration (`NEXT_PUBLIC_*`, mobile `app.json extra`) carries URLs and
labels only — never credentials.

## Rotation procedure (any credential)

1. **Prepare the new value** in the provider's console; do not revoke the old one yet.
2. **Update the backend environment** (aaPanel → the app's `.env`): replace the old value
   with the new one.
3. **Restart the backend** (`pm2 restart skoracare`). Boot runs `validateEnv()` — a
   missing or malformed credential stops startup with a named error naming the variable.
4. **Smoke the feature** (push test event, a route lookup, a voice briefing, a login).
5. **Revoke the old credential** at the provider once the smoke passes.

No step above touches application code or a mobile release. If a credential was leaked,
revoke it at the provider FIRST (step 5 and 1 swap), then rotate per the above — the
feature is unavailable until the new value is in place, which beats leaving a leaked key
live.

## Key-version convention (at-rest encryption)

Encrypted values and at-rest document ciphertext carry a version prefix (`v1:`). The
active write version is server config; readers accept the active version plus its
predecessor, so a key replacement is: add the new key, flip the write version, re-encrypt
lazily, retire the old key after the predecessor window passes. `AUTH_SECRET` rotation is
the exception: rotating it kills sessions by design (that is its emergency-off switch) —
use `SECRETS_ENCRYPTION_KEY` to keep at-rest data decryptable across an `AUTH_SECRET`
rotation.

## Guardrails

- Production credentials are **never rotated automatically** — every change above is a
  deliberate operator action.
- `validateEnv()` fails fast at boot for enabled-without-credential configurations; the
  error names every problem at once.
- The CI secret scan (`scripts/scan-secrets.mjs`) fails any build that introduces a
  credential-shaped value outside the server-side environment template (`.env.example`
  placeholder lines).
