# RescueNet AI

AI-powered Emergency Disaster Response & Relief Coordination Platform for India, built with React, TypeScript, Firebase, Leaflet/OpenStreetMap, and server-side Gemini AI endpoints.

> **Disclaimer:** RescueNet AI is a coordination and decision-support tool, not an official government emergency service. In a life-threatening emergency in India, always call **112** (or **108** for an ambulance).

---

## Features

- **Multilingual interface (EN / HI / GU):** Full English, Hindi, and Gujarati support with instant switching and persistent preference.
- **Citizen Help Requests (`/request-help`, `/my-requests`):** Location selection across all 28 Indian states and 8 union territories (plus custom city/village entry), interactive map pin, emergency flags, Indian mobile validation, request tracking, and cancellation while pending.
- **Early Warning Alerts (`/alerts`):** Fetches regional advisories from NDMA SACHET RSS with clear severity labels and optional AI plain-language explanations (`/api/alerts-explain`).
- **Shelters & Safe Routes (`/shelters`):** Verified relief camps and medical posts with occupancy, accessibility flags, optional daily water tracking (`waterAvailable` / `waterNeededPerDay` with "Low water" warning), and OpenRouteService routing avoiding verified blocked roads (`/api/route`).
- **Live Situational Map (`/live-map`):** Non-personal public request pins (`publicPins`), active shelters, and community road reports with status filtering and reporting.
- **Missing Persons (`/missing-persons`):** Privacy-first reporting — full case records are visible only to the reporter, in-scope coordinators, and admins. Only verified adult (18+) cases appear in the minimal searchable index (`missingIndex`), with explicit photo consent and sighting tips.
- **RescueNet Assistant (Citizen Chatbot):** Floating assistant visible only to signed-in citizens. Replies in English, Hindi, Gujarati, or Hinglish; delivers deterministic fixed emergency safety texts (`not_breathing` → `collapse` → `fire` → `flood` → `medical` → `general`) with 112/108 call buttons and self-harm helpline guidance (112 / Tele-MANAS 14416).
- **Coordinator Dashboard (`/coordinator`):** Scoped request queue, AI triage priority scoring (`/api/analyze`) with manual override, resource inventory (including `generator`), atomic assign/unassign/resolve transactions (`/api/match-reason`), escalation banner, shortage analysis (`/api/shortage-advice`), demand forecasting (`/api/forecast-briefing`), impact estimation (`/api/impact-summary`), road report verification, shelter management, and missing person review.
- **AI Mission Control (`/mission-control`):** Natural-language operations copilot (`/api/copilot`) for coordinators and admins. Uses fixed read/action tools with mandatory confirmation cards before executing any write via the caller's own Firestore permissions.
- **AI Disaster Digital Twin (`/twin`):** Read-only, in-memory scenario analysis over real OpenStreetMap Overpass infrastructure data (`/api/twin-map`, 24-hour cache) with hazard circles, closed-road toggles, dependency rules, side-by-side comparison, and AI summary (`/api/twin-analyze`).
- **What-If Disaster Simulator (`/simulator`):** Admin-only, read-only in-memory simulator using live city baseline data or optional practice scenario, blocked-road pins, resource gaps, shelter overcrowding redistribution, before/after charts, and AI analysis (`/api/simulate`). Always labeled `SIMULATION - not a prediction`.
- **Admin Console (`/admin`):** Manage coordinator applications, assign/revoke roles and state/city scopes, and oversee platform access.

---

## Tech Stack

- **Frontend:** React 19, Vite 8, TypeScript, Tailwind CSS v4, React Router 7, `react-i18next`, Lucide Icons, Recharts, Leaflet + OpenStreetMap
- **Backend API:** Node.js + Express (`server.ts`) mounting serverless-style `/api/*.ts` handlers
- **Database & Auth:** Firebase Authentication (email verification required for writes) & Cloud Firestore with strict role- and scope-based security rules (`firestore.rules`)
- **AI & External Services:** `@google/genai` (server-side only), OpenRouteService (optional), NDMA SACHET RSS, OpenStreetMap Overpass API, `country-state-city`

---

## Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and fill in your values (never commit `.env` or expose server secrets with a `VITE_` prefix):
   - `GEMINI_API_KEY` — required for server-side AI endpoints
   - `GEMINI_MODEL` — optional Gemini model override
   - `APP_URL` — service URL used for server configuration
   - `ORS_API_KEY` — optional OpenRouteService key for `/api/route`
   - Optional Firebase overrides (if not using `firebase-applet-config.json`): `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_DATABASE_ID`

3. **Firebase setup**
   - Ensure `firebase-applet-config.json` points to your Firebase project and Firestore database ID.
   - Deploy `firestore.rules` and `firestore.indexes.json` using the Firebase CLI or platform deployment flow.

4. **Run locally**
   ```bash
   npm run dev
   ```
   Build and run in production mode:
   ```bash
   npm run build
   npm run start
   ```

5. **Run verification checks**
   ```bash
   npm run lint
   npx tsx scripts/test-emergency-detection.mjs
   ```

---

## Admin Setup

Admin access is checked strictly from `users/{uid}.role == 'admin'` in Firestore rules and server API role checks (never hardcoded emails in code).

1. Sign in once with the intended admin account and verify its email address.
2. In the Firebase Console (Firestore Database), open `users/{uid}` for that account.
3. Set `role` to `"admin"` (string) and save.
4. Reload the app — **Admin** and **Simulator** will appear in the navigation menu.

---

## Security Highlights

- All `/api/*` endpoints (except `/api/health`) require a valid, email-verified Firebase ID token (`Authorization: Bearer ...`) and enforce server-side role checks where privileged.
- Firestore rules default to deny-all and enforce ownership, state/city coordinator scope, strict field allowlists, and `delete: if false` on primary collections.
- Citizens cannot change their own `role`/`scopeState`/`scopeCity`, read other users' requests or private missing-person/sighting records, or write resources, shelters, or assignments.
- Personal names, phone numbers, emails, and exact coordinates are stripped or redacted before sending prompts to Gemini.
- Simulator and Digital Twin operate strictly read-only in memory and never write to Firestore.

---

## Limitations

- Not connected to official emergency dispatch (112/108/NDRF/SDRF); all alerts and status changes are informational/coordination tools only.
- Rate limiting and Digital Twin Overpass caching are held in server memory and reset on server restart (or per serverless instance).
- Safe routing falls back to straight-line guidance if `ORS_API_KEY` is not configured or OpenRouteService is unavailable.
- Overpass API queries for the Digital Twin are capped at a 1.5 km radius and subject to public Overpass rate limits.
- AI features fall back to deterministic templates/rules if `GEMINI_API_KEY` is missing or the AI service times out.
- Single-page Leaflet maps disable scroll-wheel zoom to avoid trapping page scrolling; use `+`/`−` controls or pinch gestures to zoom.

---

## Data Credits

- Map tiles & infrastructure data: **© OpenStreetMap contributors** (via Overpass API)
- Official Indian disaster advisories: **NDMA SACHET RSS**
- Road routing: **OpenRouteService (HeiGIT)**
- India state and city lists: **`country-state-city`**
- Mental health support helpline referenced in safety copy: **Tele-MANAS (14416)**
