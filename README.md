# TripSplit — Vercel + Vercel Postgres Deployment Guide

A mobile-first Group Trip Expense Tracker & Splitter designed for **Vercel** + **Vercel Postgres** (Neon), with automatic `localStorage` offline fallback.

## Project Structure
- `public/index.html` — Self-contained mobile-first frontend (Tailwind CSS, Chart.js, Lucide icons)
- `api/trips/[tripId].js` — Serverless API endpoint (`GET`, `PUT`, `DELETE`) reading/writing trip state as JSONB in Vercel Postgres
- `api/trips/[tripId]/auth.js` — Invited-phone PIN setup, sign-in, and admin PIN reset
- `api/health.js` — Database health check & automatic `trips` table initialization
- `schema.sql` — Postgres table schema (`trips`)
- `vercel.json` — Routing configuration

## Trip Access and Roles
Anyone can start a new trip from the access screen or trip switcher; its creator is the trip admin and sets a six-digit PIN to continue. To join an existing trip, enter a mobile number on that trip's invite list. On first sign-in, create a six-digit PIN; future sign-ins require that PIN. PINs are stored as salted hashes, and cloud sessions expire after 30 days. Only the trip admin can change trip data, settings, invitations, or reset traveler PINs; other invited travelers have view-only access. If a number is not invited, ask the trip admin to add it or create a separate trip.

PIN setup checks that the number is invited but does not verify ownership with SMS. Share invite details only with the intended traveler. In local-only mode, PIN hashes and sessions are stored in the browser and do not provide the same protection as cloud authentication.

## Deploy to Vercel in 4 Steps
1. **Push or Upload**: Upload this folder to a GitHub repository (or run `npx vercel` inside this folder).
2. **Import in Vercel**: Go to [vercel.com/new](https://vercel.com/new) and import your repository.
3. **Add Vercel Postgres**: In your Vercel Project Dashboard, open the **Storage** tab → **Create Database** → **Postgres** (or Neon Postgres) and link it to the project. Vercel automatically injects `POSTGRES_URL`.
4. **Deploy & Share**: Redeploy if needed, open your live URL, click **Share & Export** → **Cloud Room Link**, and share the `?room=<tripId>` link with your travel group. Every phone will sync to the same Postgres record!
