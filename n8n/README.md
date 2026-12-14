# FCL Fleet WhatsApp assistant (n8n)

`fcl-whatsapp-assistant.json` is an n8n workflow. Staff send a WhatsApp message ("Where is
T 100 KLM?", "Overspeed report for yesterday", "Breakdown T 121 GHJ at Mbeya — tyre burst"), an
AI model turns it into an intent, FCL Fleet's backend (`/api/fleet-chat` on the Vercel deployment)
answers from FCL's data, and n8n sends the reply as text or as an Excel document.

It follows the same layout as the Milly Logistics assistant:

```
WhatsApp Trigger → Parse & Extract → Check Duplicate → Load Session → AI Intent Parser (Groq)
  → Build Plan → Call Backend? → Call Fleet Backend → Format reply → Finalize
  → Document or Text? → Send Document / Send Text → Update Session → Log Interaction → Mark Processed
```

## What it can do

| Ask | Intent | Reply |
|---|---|---|
| How many trucks are moving? | `fleet_status` | text |
| Where is T 100 KLM? | `current_vehicle_location` | one picture of the truck on the map, the answer as its caption |
| Details for T 100 KLM | `vehicle_information` | text |
| Who is driving T 100 KLM? | `driver_information` | text |
| Status of trip … / trip for T 100 KLM | `trip_information` | text |
| Transit report (going / return) | `transit_report` | text |
| Which trips are overdue? | `overdue_trips` | text (past day 60) |
| Who is at the border? | `border_report` | text |
| Which trucks are in the yard? | `yard_report` | text |
| Open breakdowns | `breakdown_report` | text |
| Insurance expiring / police fines | `compliance_report` | text |
| Any alerts? | `alerts` | text |
| Revenue and profit this year | `finance_summary` | text, **managers only** |

With `GEMINI_API_KEY` set, every question in the table down to here (fleet status to finance) is
answered by Gemini from all the live data, the same way as in the WhatsApp groups. The intent only
names the topic, and the fixed text above is used only if Gemini fails. The Excel reports and the
three forms below keep their own handlers. The AI parser asks a clarifying question ("which truck?")
only before a report or a form; any other question goes straight to the backend, which uses the
earlier message to work out which truck is meant.

| Daily movement / overspeed / night driving / geofence report for a day or range | `daily_movement_report`, `overspeed_report`, `night_driving_report`, `geofence_report` | summary + Excel |
| Driver performance | `driver_performance_report` | summary + Excel |
| Transit position | `transit_position_report` | summary + Excel |
| Job card for T 100 KLM — work: check turbo; check diff | `create_job_card` | creates a JC- job card |
| LPO for T 100 KLM, 300 litres / 800 km loaded | `issue_fuel_lpo` | creates an LPO (above 400 L waits for approval) |
| Breakdown T 121 GHJ at Mbeya — tyre burst | `report_breakdown` | creates BD- breakdown + job card, marks truck Breakdown |
| **Anything else**: "Which trucks are at Tunduma and since when?", "Gari ngapi ziko mpakani?", "What happened to 939?", a follow-up, "hi" | `ask_fleet` | text: Google Gemini answers from all the live data (every truck's position, speed, driver, trip and latest WhatsApp remark; breakdowns, job cards, alerts, compliance, yard, LPOs) |

Every message gets an answer: one that fits no intent goes to `ask_fleet`, which needs
`GEMINI_API_KEY` on Vercel (without it, the reply is the fleet status). The previous question
and answer are sent along, so follow-ups ("and who is driving it?") work. Finance figures go to
`manager` numbers only, in `ask_fleet` too.

When a question asks where one truck is, or asks for its map or picture (and the truck
has a GPS position), the reply is one picture with the answer as its caption (no
Maps link): the truck on the Live map with its last-24 h trail coloured by speed, stops and a card with
its details (on the Live map's satellite view, Esri imagery). If WhatsApp cannot take the picture, the text is sent instead. (The Business
API cannot make a picture open a location; in the WhatsApp groups the picture is a tappable location.) WhatsApp fetches it from a
signed link (`/api/fleet-chat-map`) that works for 15 minutes.

The Excel files are the same workbooks as the Reports page's "Export Excel" buttons. WhatsApp
fetches them from a signed link that works for 15 minutes.

**Creating records needs Supabase.** While FCL Fleet runs on the demo snapshot, the assistant
answers questions but replies that nothing was saved when asked to create a job card, LPO or
breakdown. Every reply in demo mode ends with the snapshot date and "demo snapshot, not live".

## Set up

1. **Deploy FCL Fleet on Vercel** (see the main README) and set these environment variables:
   - `FLEET_CHAT_KEY`: a long random secret, for example the output of
     `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`.
   - Demo mode: `FCL_SITE_PASSWORD` (the site access password).
     Supabase mode: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

   **Who may chat with the assistant** is managed in the app: **Users & access → WhatsApp access**.
   Add each person's WhatsApp number (with country code) and what they can do: `Manager` sees
   everything including finance, `Operations` can also create job cards, LPOs and breakdowns,
   `Viewer` can only ask. Numbers can be blocked or removed there; the backend reads the list
   (table `chat_users`) on every message, so changes apply straight away. Numbers not on the list
   get "not allowed".

   This needs Supabase mode: in demo mode the list is saved only in the browser, and the backend
   cannot see it. Until Supabase is connected, set `FLEET_CHAT_PHONES` on Vercel instead, e.g.
   `255712345678:manager,255754000111:ops,255765000222:viewer` (a number blocked in the app is
   refused even if it is on this list).

   Check it with: `curl https://<your-domain>/api/fleet-chat` (it answers `{"ok":true,…}`).

2. **Create three data tables in n8n** (Overview → Data tables), all columns of type string unless noted:
   - `fcl_processed_messages`: `message_id`, `phone`, `processed_at` (date)
   - `fcl_whatsapp_sessions`: `phone`, `session_id`, `last_user_message`, `last_bot_response`,
     `current_intent`, `collected_params`, `missing_params`, `status`, `session_updated_at` (date)
   - `fcl_chat_logs`: `message_id`, `phone`, `incoming_message`, `parsed_intent`, `structured_request`,
     `backend_status`, `response_sent`, `error_info`, `logged_at` (date)

3. **Import** `fcl-whatsapp-assistant.json` (Workflows → Import from file). Then:
   - **WhatsApp Trigger**: choose the WhatsApp OAuth credential of FCL's WhatsApp Business number.
   - **Send Document** and **Send Text**: choose the WhatsApp API credential of the same number.
   - **Groq Chat Model**: the Groq credential is pre-selected; change it if FCL uses another account.
   - **Call Fleet Backend**: replace `YOUR-FCL-FLEET-DOMAIN` in the URL with the Vercel domain, and
     create a **Header Auth** credential with name `x-fleet-chat-key` and value = `FLEET_CHAT_KEY`.
   - **Check Duplicate**, **Mark Processed**, **Load Session**, **Update Session**, **Log Interaction**:
     pick the tables from step 2.

4. **Activate** the workflow and send "hi" from an allowed number: the assistant replies with the
   list of things it can do.

A WhatsApp Business number delivers its messages to one webhook. If the Milly assistant already
uses a number, give FCL its own number (or its own Meta app), otherwise the two workflows compete.

## Privacy

Replies contain driver names and truck positions, and n8n's `fcl_chat_logs` table keeps every
question and answer. Only numbers on the WhatsApp access list get answers; keep that list short
and remove people who leave. Finance figures go to `manager` numbers only.

## Test the backend without WhatsApp

```bash
npm run try-chat -- fleet_status '{}'
npm run try-chat -- overspeed_report '{"date":"yesterday"}'
npm run try-chat -- current_vehicle_location '{"vehicle_plate":"T 100 KLM"}'
```

It reads `.env.local` (`FCL_SITE_PASSWORD`, or the Supabase keys) and calls the same handler as
the deployed function.

## The same answers in a WhatsApp group

The ops groups are read through Whapi (`/api/whapi-webhook`, see the main README), not through
this workflow. To have the bot answer in groups, tick them on the "WhatsApp bot replies" card on the
app's WhatsApp groups page; every other group stays read-only.

## Change the intents

The backend intents live in `server/fleet-chat/intents.ts` and `server/fleet-chat/reports.ts`. When
you add one, also add it to the **AI Intent Parser** system prompt in the workflow, and rebuild
(`npm run build`) so `api/` is regenerated.
