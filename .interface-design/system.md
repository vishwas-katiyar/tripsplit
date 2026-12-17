# Design System

## Direction

**Personality:** Warmth & Approachability. A tool friends use mid-trip, one-handed, often in poor light. Calm, readable, never corporate.

**Foundation:** cool neutral page (`#F2F4F8`), white surfaces, one blue accent. Green and red are reserved for money direction only.

**Depth:** soft layered shadows and tonal surfaces. No card borders. Hairlines only between list rows.

**Core idea:** answer first. Home opens with "You get back / You owe / You're all square", tinted green or red by balance, and the actions to settle sit directly beneath it.

## Tokens

### Spacing
Base: 4px. Common steps: 8, 12, 16, 24. Tap targets are 44px minimum (`h-11`); small text links use the `.hit` class to extend the touch area.

### Colors
```
--page:        #F2F4F8   (dark #09090B)
--surface:     #FFFFFF   (dark #121215)
--ink:         #0F172A   (dark #FAFAFA)
--secondary:   slate-600 (never lighter than slate-500 for text)
--accent:      brand-600 #0A62E0, hover brand-700 #0850B8 (dark text #8CB8FB)
--gets-back:   emerald-700 on tinted #E4F5EC
--owes:        rose-700 on tinted #FCEBEE
--warning:     amber-600 (budget > 75%, pending)
```
indigo and teal are remapped onto the brand ramp in the Tailwind config, so legacy classes land on the same blue.

### Radius
Concentric, soft: panels 28 to 32px, inputs 16px, buttons and chips fully rounded (pills), icon buttons circular, header and dock fully rounded.

### Typography
Font: IBM Plex Sans (tabular figures by default, which keeps money columns aligned).
Scale: 12 (floor, never smaller), 14, 16 (inputs, avoids iOS zoom), 18, 27 to 30 (position headline).
Weights: 400, 500, 600, 700. Numbers use `tabular-nums`.

## Patterns

### Primary button
Height 44px, pill, `bg-brand-600`, white 14px/600. One per view. Dock "+" is the same colour as a 56px circle.

### Floating bars (header and dock)
`.tabbar`: solid surface, hairline ring, soft shadow, fully rounded. Header = trip bar + separate action group; dock = tab bar + separate "+" button.

### Answer panel (`.hero`)
32px radius, no border, tone class `tone-owed` or `tone-owing` from the signed-in traveler's balance.

### Lists
Rows separated by `border-slate-100`, 56 to 68px high, avatar circle + two lines + trailing value. No bordered tile per item.

### Dialogs and sheets
Bottom sheets on phones (rise 28px, 260ms ease-out), centered dialogs from 640px (scale 0.97 to 1, 200ms). Escape closes, focus is trapped and returned.

## Decisions

| Decision | Rationale | Date |
|----------|-----------|------|
| Answer-first Home | The question mid-trip is "what do I owe, to whom?", not total spend. | 2026-12-17 |
| Charts behind an Insights disclosure | Useful, but not the first question; keeps Home short. | 2026-12-17 |
| Home leads with the number: a short lead line, then the amount at 48px with quieter paise | The amount is the answer, so it is the one big thing on the screen. |
| Trip clock chip ("Day 4 of 5", "Ended 3 days ago"), amber once the trip has ended and money is unsettled | Uses the trip's own dates; nudges settling at the moment it matters. |
| One next action in the hero (Share settle-up, Pay with UPI, or Add the first expense) | Home should say what to do, not just report numbers. |
| Balances as diverging bars from a centre line, not chips | Up and down is the natural shape of a settle-up; legible at a glance. |
| Spend shown as one bar segmented by category, with a 3-item legend | Shows budget used and where it went in a single glance; detail stays in Insights. |
| Tab bar shrinks to icons while scrolling down, returns on scroll up, at the top, or on keyboard focus | Gives content the screen while reading; tabs stay 44px. Collapse animates label height and bar padding only. |
| Header actions are Share and an account avatar; dark mode, Change PIN and Sign out live in the avatar's menu | Account controls belong under the person, and it frees header width on phones. Menu scales from its button (160ms). |
| Header Share creates an invite link (share sheet or copy); opening it onboards a traveler by name, number and PIN | People should be able to bring friends in from any app without the admin typing numbers. |
| "Travel lead" is a per-traveler switch (Add traveler form and the traveler sheet), shown as a pill on the roster and in the header badge | Trusted members skip approval, but the admin stays in control: leads edit only their own expenses and never delete. Enforced on the server, not just hidden in the UI. | 2026-12-17 |
| Leads get "Request delete" in place of the trash icon; it turns into "Delete requested" until the admin decides | Leads can't delete, but shouldn't have to chase the admin on chat. The ask is visible to both sides and reversible (withdraw). | 2026-12-17 |
| "Recently deleted" is a collapsed disclosure at the foot of Bills (admin only, hidden when empty); each row has a tonal pill **Restore** with the `undo-2` icon, and the "Expense deleted" toast carries an **Undo** pill | Deleting is permanent-feeling but should not be. A quiet safety net, in the same disclosure style as Insights, keeps Bills calm; no new accent or tile borders. | 2026-12-17 |
| Quick-add chips sit above the amount and only appear for descriptions logged twice or more (max five) | Logging "Chai ₹40" again should be one tap, but an empty trip shouldn't show filler suggestions. A chip fills the form; it never saves. | 2026-12-17 |
| Bills can be grouped All / By day / By place with a segmented control; day headers read "Day 2, Wed, 16 Dec" | Trips are remembered by day and place, not by a flat list. Day numbers come from the trip's start date. | 2026-12-17 |
| The summary image is a light, fixed-palette picture (blue header, big total, who pays whom, category bars) drawn on a canvas | It is meant for a group chat, so it must read the same whatever theme the sender uses, and it carries names and amounts only. | 2026-12-17 |
| Signed out means a product page: a headline that states the promise in numbers ("Eight bills. Four friends. Three payments.") with a worked example, the sign-in, invite or first-trip card in the hero, then the Home screen, how it works, features, roles and questions. Not dialogs over the app; the trip is hidden and unfocusable behind it | A signed-out visitor should not see or tab to balances, and a dialog floating over live data looked like part of the app. People arriving from a link or for the first time need to understand the product before they trust a form. Copy and figures are real; one saturated surface (the closing band); no identical card grids or caps eyebrows. | 2026-12-17 |
| Sign-in is two steps (number, then PIN) with a masked number, a show/hide toggle, auto-submit at six digits and "N tries left" | Fewer taps on the most repeated screen, and the lock-out stops being a surprise. One real PIN input (not six boxes) so autofill, paste and screen readers keep working. | 2026-12-17 |
| Logo is a map pin whose centre dot is split in two; icons are Lucide at 1.75 stroke, 2.3 when active | The earlier mark read as a leaf. One icon family and one stroke weight. |
| Toasts, sync status and main actions carry an icon (circle-check, cloud, check, undo-2) | Status should be readable without reading; a dot says nothing. |
| One blue accent, green/red for money only | Four competing accents made primary actions hard to find. | 2026-12-17 |
| Pills and circles, borderless surfaces | App felt boxy; concentric rounding matches phone hardware. | 2026-12-17 |
| One verb: "Mark paid" | Settle / Record Payment / Record Repayment overlapped. | 2026-12-17 |
| Amount-first Add Expense; payer/split collapsed to one line | Logging a bill is the most frequent action. | 2026-12-17 |
| No autofocus on phones | Keyboard would cover the form (Vercel guideline). | 2026-12-17 |
| Sentence case for UI text | Deliberate deviation from Vercel's Title Case guideline; friendlier tone. | 2026-12-17 |
