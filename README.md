# TripSplit

A mobile-first group trip expense tracker and splitter. Log who paid, split it fairly, and see in one glance who owes whom. Built as one self-contained web page plus a small serverless API on **Vercel** + **Vercel Postgres** (Neon). It works offline-first with `localStorage`, installs as an app (PWA), and runs locally with no account at all.

**Contents**
1. [Features at a glance](#features-at-a-glance)
2. [Using the app](#using-the-app): Home, Bills, Balances, Settings
3. [Expenses in detail](#expenses-in-detail)
4. [People, roles and access](#people-roles-and-access)
5. [Settling up and the shared pool](#settling-up-and-the-shared-pool)
6. [Sharing and exporting](#sharing-and-exporting)
7. [Data safety](#data-safety)
8. [Limits](#limits)
9. [For developers](#for-developers): structure, API, data model, tests
10. [Run locally](#run-locally-no-vercel-account-needed) and [Deploy](#deploy-to-vercel-in-4-steps)

---

## Features at a glance

| Area | What you get |
|---|---|
| **Expenses** | Amount-first form, 8 currencies with per-expense exchange rate, one or several payers, four split modes (equal, exact, percent, shares), receipt photos, categories, an optional **place**, and **quick-add chips** for things you buy again and again |
| **Home** | "What do I owe or get back?" first: a hero card tinted by your balance, one next action, who is up and down, where the money went, and a trip clock ("Day 2 of 5") |
| **Bills** | Search and filter, plus **All / By day / By place** views (Day 1, Day 2 from the trip start) |
| **Balances** | Minimum number of payments to settle everyone, UPI "Pay" links, a shared **kitty** with refund and top-up |
| **People** | Phone number + 6-digit PIN sign-in, **invite links** that onboard friends by themselves, self-service PIN change |
| **Roles** | **Admin**, **Travel lead** (adds expenses with no approval), and **Member** (requests expenses) |
| **Approvals** | Members request expenses, leads request deletes, the admin approves, edits or rejects |
| **Safety** | **Recently deleted** (7-day undo), an activity log, and protection against stale saves overwriting other people's changes |
| **Sharing** | WhatsApp-ready text summary, a **summary image** (share or save as PDF), CSV and JSON export, and a read-only snapshot link |
| **App feel** | Installable PWA, dark and light themes, live sync every few seconds, works without the cloud |

---

## Using the app

The app has four tabs along the bottom (the bar shrinks to icons while you scroll down). The header shows the trip, your role, sync status, **Share**, and your avatar (account menu: theme, **Change PIN**, **Sign out**).

### Home
- **Hero card:** your position in one line ("You get back ₹4,800", "You owe ₹1,200" or "You're all square"), tinted green or red, with one next action (**Share settle-up**, **Pay with UPI**, or **Add the first expense**).
- **Trip clock:** "Starts in 3 days", "Day 2 of 5", "Ended 3 days ago" from the trip dates, turning amber once the trip has ended and money is still unsettled.
- **Who's up and down:** each traveler as a bar from a centre line, so who is owed and who owes reads at a glance.
- **Where the money went:** one bar split by category, plus budget used when a budget is set.
- **Insights** (collapsed): spend by category and by day, and a daily-pace badge against your budget.
- **Recent expenses**, and a banner when requests are waiting for the admin.

### Bills
Every expense, newest first, with search (description, category or place) and filters for category, payer, participant and date. The **All / By day / By place** switch regroups the list:
- **By day** shows "Day 2, Wed, 16 Dec" counted from the trip's start date, each with its total and the places visited.
- **By place** lists the largest total first, with "No place" last.

Your choice is remembered on the device. Requests waiting for the admin and the **Recently deleted** list also live here.

### Balances
Who pays whom (the fewest transfers), each traveler's paid and share, the shared pool (when switched on), and the **Mark paid** flow to record a repayment.

### Settings
Trip name, base currency, overall budget, start and end dates, the shared-pool switch, per-category budget targets, and the traveler roster. Admins can add travelers, tap anyone to edit or remove them, and load a sample trip or reset the trip data. Everyone else sees the roster read-only.

---

## Expenses in detail

**Adding one** (the **+** button): type the amount and what it was for, and you are done. "Paid by you, split equally among all 3" is one line you can tap to change.

- **Amount and currency:** INR, USD, EUR, GBP, AED, THB, JPY and SGD. For a foreign currency the app suggests a rate to the trip's base currency; edit it if you paid a different rate. The converted amount is shown before you save.
- **Who paid:** a single payer, several payers (their amounts must add up to the total), or the shared pool.
- **How it is split:**
  - **Equally** between the people you tick.
  - **Exact amounts** per person (must add up to the total).
  - **Percentages** (must add up to 100%).
  - **Shares**, such as 2 shares for a couple and 1 for a single traveler.
- **Receipt:** snap or upload a bill photo. It is shrunk on the device before it is stored.
- **Date and category:** Accommodation, Food & Dining, Transportation, Activities, Groceries, Shopping, Other.
- **Place (optional):** up to 60 characters, with suggestions from places you have already used. Used by search and the By place view.
- **Quick add:** the trip's own repeat purchases (anything logged at least twice, such as "Chai" or "Cab") show as up to five chips above the amount, most frequent first. A chip fills in the description, amount and category from the latest entry. You can change anything, and nothing is saved until you press Save. It is hidden when editing, and when the trip has no repeats yet.

Rounding is handled for you: splits always add up to the exact total, to the paisa.

---

## People, roles and access

### Roles

| | Admin | Travel lead | Member |
|---|:-:|:-:|:-:|
| See the trip, balances and expenses | ✓ | ✓ | ✓ |
| Add an expense | directly | **directly, no approval** | sends a **request** |
| Pay from the shared pool | ✓ | ✓ | no |
| Edit an expense | any | **only ones they added** | no |
| Delete an expense | ✓ | asks the admin (**Request delete**) | no |
| Record repayments, pool deposits and refunds | ✓ | no | no |
| Settings, roster, budgets, invites, PIN resets | ✓ | no | no |
| Restore from Recently deleted | ✓ | no | no |
| Import a backup, reset the trip | ✓ | no | no |
| Change own PIN, sign out, export, summary image | ✓ | ✓ | ✓ |

The admin is whoever created the trip. Their mobile number is the trip's identity: it cannot be edited or removed, and Reset Trip, Import JSON and Load Sample Trip all keep it, so the admin can never be locked out. Every rule above is enforced by the server, not just hidden in the interface.

### The signed-out page
Anyone who is not signed in sees a product page, not a bare form. Nothing of the trip shows (or can be tabbed to) behind it until you are in.
- **Hero:** the headline "Eight bills. Four friends. Three payments." with a worked example under it (an example trip: 8 bills, ₹16,000, a ₹4,000 share, and the three payments that settle it; the figures are real, not marketing numbers), and the card people act on, on the right (stacked below the headline on phones).
- **The card depends on how you arrived:** a **room link** (`?room=…`) shows *Sign in* to that trip, an **invite link** (`&join=…`) shows *You're invited*, and a **first visit** with no trip and no link shows *Start your first trip*, with *I already have a trip, sign in* beside it. *Start a trip* is also in the navigation and the closing band.
- **Below it:** a picture of the Home screen, how it works (start a trip, add bills, settle up), what it handles (split modes, eight currencies, the kitty, UPI, invite links, receipts, undo, install), who can do what (Admin, Travel lead, Member), common questions and a closing call to action. The copy only states what the app does; there are no invented numbers or testimonials.
- Placeholder names used across the page and the sample trip are Vishwas, Mainka, Sarthak and Pranjal.

### Signing in
- **Two steps.** Enter your mobile number, then your PIN. The second step shows your number masked (`•••• 4444`) with a **Change** link, says *Welcome back* or *Create your PIN*, and has a **Show/Hide** toggle on the PIN. Digits only, and a numeric keypad on phones.
- **Fewer taps.** The form submits itself when the sixth digit is in (when creating a PIN, after the confirmation). The keyboard's Go key works from the number field too.
- **Clear feedback.** A wrong PIN says how many tries are left (*Incorrect PIN. 4 tries left.*, and a warning on the last one), clears the field and puts the cursor back. Messages disappear as soon as you edit a field. A mismatched confirmation clears only the confirmation.
- **Forgot your PIN?** The PIN step explains it: ask the trip admin to reset it in Settings, then sign in with your number and choose a new one.
- **Easy-to-guess PINs are refused** when a PIN is created or changed (repeats like `111111`, runs like `123456` or `890123`, repeating blocks like `121212` or `112233`, a short list of popular keypad PINs, and your own number). This is a light guard on top of the real protections, the invited-number requirement and the lock-out below; existing PINs keep working. The server enforces it and the page checks first for an instant message.
- **Password managers and autofill** work: the number field is marked as the username, the PIN as `current-password` (or `new-password` when creating one), and the six digits are one real input so paste works.
Anyone can start a new trip from the access screen or the trip switcher; its creator becomes the admin and sets a 6-digit PIN. To join an existing trip, enter a mobile number that is on its list. On the first sign-in you create a PIN; after that you sign in with it.
- PINs are stored as salted hashes, and cloud sessions last **30 days**.
- Five wrong PINs lock that account for **15 minutes**. Wrong guesses in *Change PIN* count toward the same limit.
- **Change PIN** (avatar menu) lets anyone pick a new PIN themselves; their other devices are then signed out. **Sign out** ends the session right away.
- If someone forgets their PIN, the admin resets it from the traveler's sheet in Settings.
- PIN setup checks that the number is invited but does **not** verify ownership by SMS, so share invitations only with the intended person. In local-only mode (or when the server is unreachable) PINs and sessions live in the browser and do not give the same protection as cloud sign-in.

### Inviting travelers (share link)
For the admin, the header **Share** button creates an invite link and opens a sheet with **Share link** (your phone's share sheet, so any app works) and **Copy link**. The link looks like `/?room=<trip>&join=<token>`.
- Whoever opens it sees "<admin> invited you", adds a name and mobile number, chooses a PIN, and is on the trip as a **member**.
- They appear in the roster as "joined by link" and in the activity log, and the admin's app picks them up within seconds.
- The link works for **30 days**; anyone who has it can join, so send it only where you trust the audience. **Reset link** stops every older link and does not affect people who already joined.
- A number that is already on the trip with a PIN can't join twice; it is sent to sign-in. Trips are capped at 60 travelers.
- The older way still works too: the admin adds a name and number in Settings.

### Member expense requests
Members cannot edit the trip, but they can tap **+** to **request an expense** (what they paid, who shares it, optional receipt and place). Requests never go straight into the trip, and members can never pay from the shared pool.
- The admin sees a banner on Home and a badge on Bills, then reviews each request: **Approve** (adds it as submitted), **Edit & approve** (opens the normal form first), or **Reject** (with an optional reason).
- Members see their own requests with a status and any reason, and can **Withdraw** a pending one. Approved expenses carry a "Requested by" tag.
- Requests live in their own table, so one is never lost when the admin saves the trip at the same moment. A member can have up to 20 pending.

### Travel lead (add expenses without approval)
The admin can mark any traveler as a **Travel lead**: with the switch on the *Add traveler* form, or by tapping the traveler in Settings. Leads show a "Travel lead" pill in the roster and a badge in the header.
- A lead's **+** adds an expense straight into the trip, with an "Added by" tag and an activity-log entry. They may also pay from the shared pool.
- A lead can **edit only the expenses they added**. Nobody but the admin can change the admin's entries, settings or roster, and **only the admin can delete**.
- **Request delete:** on an expense they added, a lead taps *Request delete* (with an optional reason). The admin sees a *Delete request* with **Delete expense** or **Keep it** (with an optional note). Approving deletes it on the server in one step; the lead sees *Deleted* or *Kept*, and can withdraw a pending request.
- The server validates every lead expense (amounts and splits must add up, everyone must be on the roster), stamps who added it so it can't be forged, and stops honouring the switch the moment the admin turns it off.

Requests, lead expenses and invite links need the cloud (a signed-in session on the hosted app); they are not available in local-only mode.

---

## Settling up and the shared pool

- **Who Pays Whom** (Home and Balances) shows the minimum transfers. If the person owed has a UPI ID, **Pay with UPI** opens your UPI app with the amount filled in. **Mark paid** records a repayment between travelers.
- **Shared pool (kitty):** switch it on in Settings to take upfront deposits and pay bills from it. If money is left over, the list shows `Shared Pool ↩ Traveler`; tap **Refund** to record the payout (stored as a negative deposit). If the pool is overspent, tap **Top up** to record the missing deposit. When both are done the trip reads "All Settled Up".
- The **base currency is locked** once amounts exist (changing it would silently relabel every figure). Reset the trip data first if you need a different one.

---

## Sharing and exporting

**Header Share → Summary, export and backup** (for members, and for local-only trips, the **Share** button opens this directly).

- **Group chat summary:** a text summary of balances and who pays whom, with **Copy for WhatsApp**. The Home hero's **Share settle-up** sends the same text through your phone's share sheet.
- **Summary image:** a picture of the trip: total spent, per-person share, who pays whom, and where the money went. **Share image** opens the share sheet (WhatsApp and so on) or downloads a PNG where files can't be shared, and **Save as PDF** prints just the picture. It is drawn in the browser, in a fixed light style so it reads the same whatever theme you use, and it shows **names and amounts only**: no phone numbers, UPI IDs or receipts.
- **Export CSV** (date, category, description, original and converted amounts, payers, split) and **Export JSON** (a full backup). **Import JSON** restores a backup (admin only).
- **Read-only snapshot link:** a frozen, view-only copy of today's totals and expenses in the link itself. It leaves out phone numbers, UPI IDs, receipts and the activity log, but **anyone holding the link can read it**.
- **Room link:** the live trip. It needs an invited number and PIN, and the page opens on the right trip (and tab) from `?room=…&tab=…`.

---

## Data safety

- **Recently deleted:** deleting an expense is not final. Whether the admin deletes it or approves a lead's delete request, it moves to **Recently deleted** at the bottom of Bills (admin only; hidden when empty). Each item shows what it was, its amount, who deleted it and "x days left". **Restore** puts it back (same id, or a new one if that id is taken now), logs it, and updates balances; right after a delete the toast also offers **Undo**. Items are kept for **7 days**, up to **50**, and receipt images are not kept. If an item names someone who has since left the trip, restore is refused with a message and the item stays. Reset Trip clears the list.
- **Activity log:** adds, edits, deletes, restores, approvals, joins, role changes and more are recorded with who did them (the latest 100 are kept).
- **Stale saves can't erase other people's work:** the admin's app saves the whole trip, so the server compares the save with what changed since the version the app started from (`x-base-updated-at`). People who joined by link, expenses a travel lead added, and expenses the server deleted (with their trash entries) are carried over instead of being overwritten, while removing a traveler or an expense on purpose still works.
- **Live sync:** open apps pull updates about every 8 seconds while the page is visible, and show the sync state in the header.
- **Offline fallback:** each trip is also kept in the browser's `localStorage` ("Saved on this device"), and the PWA shell loads without a connection. Changes by members and leads need the server.

---

## Limits

| What | Limit |
|---|---|
| Travelers per trip | 60 |
| Trip data per save | 4 MB (remove some receipt images if you hit it) |
| Receipt image | about 1.5 MB after compression |
| Expenses added through the lead endpoint | 5,000 per trip |
| Pending requests per member | 20 |
| Place text | 60 characters |
| Recently deleted | 7 days, 50 items |
| Activity log | latest 100 entries |
| Invite link | valid 30 days |
| Signed-in session | 30 days |
| Wrong PIN attempts | 5, then 15 minutes locked (the page counts down the tries left) |

Not built yet: SMS verification of phone numbers, adding expenses offline for leads and members (they need a connection), and per-lead spend limits.

---

## For developers

### Project structure
- `public/index.html`: the whole frontend in one file (Tailwind via CDN, Chart.js, Lucide icons, plain JavaScript). It sanitises every trip document that enters the app (local, cloud, import, snapshot).
- `public/sw.js`, `public/manifest.json`, `public/icon.svg`: the installable PWA shell (network-first pages, offline fallback).
- `api/trips/[tripId].js`: read, save and delete the trip document (JSONB), including the stale-save merge.
- `api/trips/[tripId]/auth.js`: PIN setup, sign-in, sign-out, PIN change and reset, invite links and joining.
- `api/trips/[tripId]/requests.js`: expense requests and delete requests.
- `api/trips/[tripId]/expenses.js`: a travel lead's direct add, edit and delete.
- `api/_lib/`: `db.js` (access and one-time schema creation), `tripAuth.js` (PINs, sessions, trip validation), `requests.js`, `expenses.js` (validation, trash-aware delete).
- `api/health.js`: database health check.
- `dev/`: the local server (`server.mjs`), an embedded Postgres shim (`localSql.js`) and the API smoke test (`api-smoke.mjs`). It is local-only: `.vercelignore` keeps it out of deployments, and `api/_lib/db.js` loads it through an environment path so the deployed functions never bundle the embedded database.
- `schema.sql`, `vercel.json` (routing and cache headers), `.env.example`.
- `.interface-design/system.md`: the design system and a log of design decisions.

### API
All routes are under `/api/trips/:tripId`. Signed-in calls send the session in the `x-actor-session` header; responses are never cached.

| Route | Who | What |
|---|---|---|
| `GET /` | any invited, signed-in traveler | The trip document, `updatedAt`, and requests (all for the admin, only their own for others). The admin also gets the trash. |
| `PUT /` | admin (or the creator, for a brand-new trip, with `x-actor-phone`) | Save the whole trip. Send `x-base-updated-at` so stale saves merge safely. |
| `DELETE /` | admin | Delete the trip and its auth data. |
| `POST /auth` | varies | Actions `status`, `setup`, `login`, `logout`, `change_pin`, `reset_pin` (admin), `invite` and `revoke_invite` (admin), `join_info`, `join`. |
| `POST /requests` | signed-in traveler | `submit`, `withdraw`, `request_delete` (travel lead), `decide` (admin: approve or reject). |
| `POST /expenses` | admin or travel lead | `add_expense`, `update_expense` (leads: their own only), `delete_expense` (admin only). |
| `GET /api/health` | anyone | Confirms the database connection. |

### Data model
- `trips`: one row per trip, the whole trip as JSONB (`travelers`, `expenses`, `poolDeposits`, `settlements`, `categoryBudgets`, `activityLog`, `trash`, settings) plus `updated_at`.
- `trip_member_pins`: salted PIN hashes and the failed-attempt lock per traveler.
- `trip_auth_sessions`: signed-in sessions (30 days).
- `trip_requests`: expense and delete requests, with a status and the admin's note.
- `trip_invites`: the single active invite token per trip.

Tables other than `trips` are created automatically the first time the API runs. An expense carries its `payers`, `splits` and `splitMode`, an optional `place`, and, for lead or approved entries, `addedBy`, `addedByPhone`, `addedAt` or `requestedBy`.

### Tests
`dev/api-smoke.mjs` runs about 165 end-to-end checks against a running server: sign-in, PIN rules and lockout, roles, requests, invite links, travel leads, place tags, delete requests, the trash, and stale-save protection. It exits with an error if any check fails.

---

## Run locally (no Vercel account needed)
```bash
npm install
npm run dev:local        # http://localhost:3000 — the real API handlers on an embedded Postgres
node dev/api-smoke.mjs   # in a second terminal; optional argument: base URL
```
Data from `dev:local` lives in memory and resets when the server stops. The server picks up page changes immediately but caches the API code, so restart it after changing anything under `api/`. To test on another port without disturbing a running server, set `PORT` first (for example `PORT=3001 npm run dev:local` in a POSIX shell, or `$env:PORT=3001; npm run dev:local` in PowerShell) and pass that URL to the smoke test. `npm run dev` (`vercel dev`) also works if you have the Vercel CLI and a linked database.

## Deploy to Vercel in 4 Steps
1. **Push or upload:** put this folder in a GitHub repository (or run `npx vercel` inside it).
2. **Import in Vercel:** go to [vercel.com/new](https://vercel.com/new) and import the repository.
3. **Add Vercel Postgres:** in the project's **Storage** tab, create a **Postgres** (or Neon Postgres) database and link it. Vercel injects `POSTGRES_URL` for you (see `.env.example`). If you set it yourself instead, use the **pooled** connection string, the one whose host contains `-pooler`: the app's database client rejects the direct one, and `/api/health` will tell you so.
4. **Deploy and share:** redeploy if needed, open your live URL, create a trip, then tap **Share** and send the invite link to your group. Each traveler joins with a name, number and PIN and sees updates within seconds. `/api/health` confirms the database is connected.
