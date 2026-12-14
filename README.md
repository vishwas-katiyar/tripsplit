# TripSplit — Vercel + Vercel Postgres Deployment Guide

A mobile-first Group Trip Expense Tracker & Splitter designed for **Vercel** + **Vercel Postgres** (Neon), with automatic `localStorage` offline fallback.

## Project Structure
- `public/index.html` — Self-contained mobile-first frontend (Tailwind CSS, Chart.js, Lucide icons)
- `api/trips/[tripId].js` — Serverless API endpoint (`GET`, `PUT`, `DELETE`) reading/writing trip state as JSONB in Vercel Postgres
- `api/health.js` — Database health check & automatic `trips` table initialization
- `schema.sql` — Postgres table schema (`trips`)
- `vercel.json` — Routing configuration

## Deploy to Vercel in 4 Steps
1. **Push or Upload**: Upload this folder to a GitHub repository (or run `npx vercel` inside this folder).
2. **Import in Vercel**: Go to [vercel.com/new](https://vercel.com/new) and import your repository.
3. **Add Vercel Postgres**: In your Vercel Project Dashboard, open the **Storage** tab → **Create Database** → **Postgres** (or Neon Postgres) and link it to the project. Vercel automatically injects `POSTGRES_URL`.
4. **Deploy & Share**: Redeploy if needed, open your live URL, click **Share & Export** → **Cloud Room Link**, and share the `?room=<tripId>` link with your travel group. Every phone will sync to the same Postgres record!
