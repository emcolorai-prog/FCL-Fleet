FCL Fleet - Logistics & Business Suite

HOW TO OPEN
  Double-click index.html. It runs in any modern browser (Chrome / Edge recommended).
  No installation, server or internet needed (with internet, the intended fonts load).

DATA
  The app shows FCL's own data from the fcl-ops export of 3 December 2026 (69 trucks,
  GPS, tracking report, Finance trip P&L, breakdowns, fines, insurance, WhatsApp ops
  groups). The sample/demo fleet has been removed. The green strip at the top shows the
  snapshot dates; "Data sources & gaps" explains every source and what is still missing.
  Changes you make are saved in this browser. Settings > Data & privacy > "Reload FCL data"
  restores the original snapshot.

FCL DATA - WHAT TO KNOW
  - Snapshot: GPS to 3 Dec 2026, tracking report to 24 Nov, Finance to 22 Nov.
  - Currency: Finance's trip figures do not state a currency. They are shown as USD
    and marked "unconfirmed" until FCL Finance confirms.
  - Not in the export yet (shown as gaps, never invented): truck-trailer pairing,
    driver register, agreed rate table, fuel / LPO data. The transport team will
    provide these using master-data-template.xlsx.
  - Trip health uses FCL's tracking rule: on track to day 44 of a round trip,
    watch to day 60, overdue to day 100, urgent beyond.

PERSONAL DATA - KEEP WITHIN THE PROJECT
  The FCL data contains personal data (driver names and WhatsApp messages).
  It lives only in:
    ../source-data/fcl-export-2026-12-03/   (the original export)
    assets/js/fcl-data.js                    (the processed snapshot)
  Do not email, upload or publish these files or this folder outside the project.
  Phone numbers in WhatsApp messages are masked in the app.
  To share the app with someone outside the project, remove assets/js/fcl-data.js
  first; the app then opens as an empty workspace.

REFRESHING THE FCL DATA
  When a new export arrives, unzip it into ../source-data/ and run (Node.js 18+):
    node tools/build-fcl-data.js "../source-data/<export folder>/csv"
  This rebuilds assets/js/fcl-data.js (takes about 15 seconds for 1.5M GPS rows).
  Reload the browser; the app picks up the new snapshot automatically.

USEFUL SHORTCUTS
  Ctrl+K  search & command palette      N  quick create menu
  T       toggle dark mode
  ?       all shortcuts                  G then D/T/F  go to Dashboard/Trips/Fleet

MODULES
  Command centre, Live tracking, Trips & dispatch (transit report, checkpoints),
  Fleet, Drivers, Fuel & LPO, Workshop (job cards, breakdown register), Inventory & tyres,
  Customers & orders, Finance (trip P&L, invoices, payables, trip vouchers),
  Compliance, Reports, AI assistant, Automations, Integrations, Users & access
  (incl. user activity), Settings.

HOSTED SITE (Vercel)
The plain data file (assets/js/fcl-data.js) never leaves this computer. The hosted
site uses an encrypted copy (assets/js/fcl-data.enc.js) and asks for an access
password before it shows anything. After refreshing the data, run:
    node tools/encrypt-data.js
then commit and push fcl-data.enc.js. The password is kept in .site-password
(not in git). To change it: node tools/encrypt-data.js "new password".
