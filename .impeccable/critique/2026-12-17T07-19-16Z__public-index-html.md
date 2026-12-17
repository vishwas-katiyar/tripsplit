---
target: TripSplit UI/UX (public/index.html)
total_score: 21
max_score: 40
na_heuristics: 
p0_count: 0
p1_count: 4
timestamp: 2026-12-17T07-19-16Z
slug: public-index-html
---
Method: dual-agent (A: design-review agent, B: detector + browser-evidence agent). Detector CLI ran degraded (HTML parser modules missing; regex fallback = undercount). In-browser scan unaffected.

## Design Health Score: 21/40 (Acceptable)

| # | Heuristic | Score | Key issue |
|---|-----------|-------|-----------|
| 1 | Visibility of system status | 2 | "Saved locally" reads like a sync error; toasts not aria-live and top-right; no balance readback after settling |
| 2 | Match system / real world | 3 | Kitty/UPI/WhatsApp fit; Settle / Settle Up / Record Payment / Record Repayment / Refund overlap |
| 3 | User control and freedom | 2 | Native confirm(); no undo |
| 4 | Consistency and standards | 2 | Primary buttons blue/black/emerald/teal; ISO dates in rows vs mm/dd/yyyy pickers |
| 5 | Error prevention | 2 | Reset + Load Sample beside Save; settle modal prefill and refund cap are good |
| 6 | Recognition rather than recall | 3 | Prefills help; transfers on Home, per-person balances on Balances |
| 7 | Flexibility and efficiency | 2 | No recents / remembered payer or category; Amount is 4th field |
| 8 | Aesthetic and minimalist design | 2 | ~10 cards on Home; chart-heavy for a who-owes-whom job |
| 9 | Error recognition and recovery | 2 | Transient toast errors; wrong settlement fixed only by delete + re-add |
| 10 | Help and documentation | 1 | None; Net Deposited / Kitty / Owed vs Owes unexplained |

## Design specificity verdict
Category-interchangeable. Inter 100% of text, indigo-to-blue gradient logo, white slate cards, borrowed iOS glass tab bar, four competing accents (indigo, iOS blue, teal, emerald). Product logic (minimum transfers, UPI deep links, kitty refund) is specific; visuals do not express it. Sign-in gate is the most generic screen (no mark, no trip name).

Deterministic: overused-font (Inter), ai-color-palette (indigo gradient), nested-cards 13-15 per view, 43 text elements <12px (10px tab labels, 9px), 21/26 visible interactive elements <44px (Settle 48x26, UPI 34x25, Refund 55x26, Manage 46x16, trip select 210x22), contrast: "Initial kitty" 2.45:1, white on #ff3b30 3.5:1, white on #007aff 4.0:1; 62/184 controls without accessible name; no :focus-visible rules; no skip link.
False positives: broken-image on receiptModalImg (src filled at runtime), text-overflow hits (intentional truncate), CLI gray-on-color (class-name matches).
Discounted from A: claim that members see an unusable Add button (members now get a working "Request an expense" FAB).

## Priority issues
- [P1] Home answers the wrong question (hero = total spend + budget; "my position" is a small grey chip; charts add ~3 screens). Fix: lead with "You get back / You pay", total secondary, charts behind Insights. Command: layout
- [P1] Add Expense wrong shape for the core loop (Receipt, Date, Category, Description, Amount, Currency, Paid By, Split; Paid By x Split below fold with keyboard up). Fix: Amount first, one-line payer/split summary that expands on change, remember last payer/category. Command: layout
- [P1] Settle moment has no weight or readback (26px buttons, bare 7165.99 without symbol, flat toast, Owed/Owes one letter apart, transfers live on Home). Fix: sentence headline, one verb, 44px targets, inline "you're square", gets back/pays wording, move transfer list to Balances. Command: clarify
- [P1] Accessibility and touch floor (no dialog role/Escape/focus trap on 7 modals, no aria-live toasts, chips colour-only, 12 icon-only buttons unlabeled, 33 placeholder-only inputs, 10px tab labels, no focus-visible). Fix: dialog semantics, aria-live/pressed, labels, focus-visible, 12px/44px/4.5:1 floors. Command: harden, polish
- [P2] No visual identity (generic indigo/blue/glass; gate has no brand or trip name). Fix: one palette with one primary, typeface and mark owned by a shared-trip product, rebuild gate around the invited trip. Command: typeset, colorize

## Persona red flags
Casey: 26px Settle/UPI/Refund, 16px Manage; FAB + tab bar cover last transfer row; unlabeled adjacent edit/delete; red Bills badge reads as alerts; toast top-right.
Jordan: gate has no trip name/inviter; create-vs-enter PIN unexplained; unexplained jargon; no help.
Sam: 7 modals w/o dialog semantics; toasts not announced; colour-only chip state; 62 unnamed controls; no skip link/focus-visible.
Organiser: only data-entry clerk; no per-debtor WhatsApp reminder with UPI link; partial settlements not visible on debtor row.

## Minor observations
Brand name hidden below sm; ISO dates; daily chart has target badge but no target line; destructive actions beside Save; dark mode via !important overrides (new utilities untheme); desktop is stretched phone column; trip name truncates; Settle Up wraps at 375px.

## Questions
1. If Home showed one number and one sentence, why isn't it "You get back ..."?
2. Does a friends' tracker need an analytics dashboard?
3. What would it look like if it felt like the trip, not a bank?
