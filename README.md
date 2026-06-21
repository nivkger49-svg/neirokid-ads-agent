# NeiroKid Ads Agent

Isolated report-only Meta Ads analytics agent for NeiroKid.

Architecture and agent routing rules:

- [Ads Agent Architecture](docs/ADS_AGENT_ARCHITECTURE.md)

## Isolation Rule

This project is fully isolated from the existing NeiroKid app.

- Do not modify the existing NeiroKid app.
- Do not import code from the existing NeiroKid app.
- Do not write to NeiroKid production databases.
- Do not change existing NeiroKid workers, frontend, backend, payments, subscriptions, analytics pipeline, or deploy flow.
- The only allowed NeiroKid integration is read-only analytics access through `ANALYTICS_DB`.

## Report MVP Scope

The report engine is strictly `report_only`.

Allowed:

- read Meta Graph Marketing API insights using `ads_read`;
- read NeiroKid analytics data in read-only mode;
- calculate metrics;
- store metrics, reports, logs, and errors in `ADS_AGENT_DB`;
- generate markdown/JSON reports.

Not allowed in MVP:

- `ads_management`;
- budget changes;
- pause/resume ads, adsets, or campaigns;
- campaign/ad/adset creation;
- Telegram approval;
- action execution;
- AI decision-making.

Bulk creative launch is a separate gated module. It does not change report mode and is disabled by default.
Default copy rule: copy variants must not multiply ads. First-test ad count is `videos * bidCaps`.

## Structure

```txt
neirokid-ads-agent/
  backend/
  frontend/
  migrations/
  package.json
  wrangler.toml
  .env.example
  README.md
```

## Endpoints

- `GET /health`
- `POST /reports/run`
- `POST /reports/send-telegram`
- `GET /reports/latest`
- `GET /reports/:date`
- `GET /meta/top?days=7&level=ad&sort=top_ctr`
- `POST /launches/preview`
- `GET /launches/:id`

## Setup

```bash
npm install
npm run dev
```

Set secrets:

```bash
npx wrangler secret put META_ACCESS_TOKEN
npx wrangler secret put REPORT_API_KEY
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
```

Configure `META_AD_ACCOUNT_ID`, `META_API_VERSION`, D1 bindings, and the read-only analytics binding in `wrangler.toml`.

`META_AD_ACCOUNT_ID` remains the default report account. Named account selectors can be configured with:

```env
AD_ACCOUNT_MAIN=act_...
AD_ACCOUNT_TEST=act_...
AD_ACCOUNT_SCALE1=act_...
AD_ACCOUNT_SCALE2=act_...
META_LAUNCH_AD_ACCOUNT_ID=act_...
```

For MVP:

- `main`: reports only;
- any non-main `AD_ACCOUNT_*`: creative launch capable;
- `test`: default creative launch account.

Scheduled Telegram reports run for both accounts by default:

```env
SCHEDULED_REPORT_ACCOUNTS=main,test
```

Cron sends separate report messages per account, so main and test metrics are not mixed.

## First Run Runbook

Do not deploy the Worker until explicitly approved.

Create the isolated ads-agent D1 database:

```bash
npx wrangler d1 create neirokid_ads_agent_db
```

Copy the returned `database_id` into `wrangler.toml`:

```toml
[[d1_databases]]
binding = "ADS_AGENT_DB"
database_name = "neirokid_ads_agent_db"
database_id = "RETURNED_DATABASE_ID"
```

Configure the read-only analytics binding:

```toml
[[d1_databases]]
binding = "ANALYTICS_DB"
database_name = "READONLY_ANALYTICS_DATABASE_NAME"
database_id = "READONLY_ANALYTICS_DATABASE_ID"
```

Apply migrations:

```bash
npx wrangler d1 migrations apply neirokid_ads_agent_db
```

Set the Meta read-only token:

```bash
npx wrangler secret put META_ACCESS_TOKEN
```

Start locally:

```bash
npm run dev
```

Check health:

```bash
curl http://127.0.0.1:8787/health
```

Run a report manually:

```bash
curl -X POST -H "x-api-key: XXX" "http://127.0.0.1:8787/reports/run"
curl -X POST -H "x-api-key: XXX" "http://127.0.0.1:8787/reports/run?account=test"
```

Run a report for a specific date:

```bash
curl -X POST -H "x-api-key: XXX" "http://127.0.0.1:8787/reports/run?date=2026-06-10"
```

View latest report as JSON:

```bash
curl -H "x-api-key: XXX" http://127.0.0.1:8787/reports/latest
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/reports/latest?account=test"
```

View latest report as markdown:

```bash
curl -H "x-api-key: XXX" -H "Accept: text/plain" http://127.0.0.1:8787/reports/latest
```

View report by date:

```bash
curl -H "Authorization: Bearer XXX" http://127.0.0.1:8787/reports/2026-06-10
```

Send a report to Telegram:

```bash
curl -X POST -H "x-api-key: XXX" "http://127.0.0.1:8787/reports/send-telegram?date=2026-06-10"
```

View Meta-side entity history:

```bash
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/meta/top?days=7&level=ad"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/meta/top?days=7&level=ad&account=test"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/meta/top?days=30&level=campaign&sort=top_spend"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/meta/top?days=30&level=adset&sort=highest_clicks"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/meta/top?days=30&level=ad&sort=lowest_meta_cpa"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/meta/top?days=30&level=ad&sort=highest_meta_purchases"
curl -H "x-api-key: XXX" -H "Accept: text/plain" "http://127.0.0.1:8787/meta/top?days=30&level=ad&sort=lowest_cpc"
```

`/meta/top` reads only stored rows from `ADS_AGENT_DB.meta_daily_metrics`.
It uses only the latest finished `report_run_id` per `report_date`, so repeated manual report runs do not double-count a date.
It also includes Meta-attributed purchase signals when Meta Insights returns them:

- `actions_json`
- `cost_per_action_type_json`
- `action_values_json`
- `purchase_roas_json`
- `meta_purchases`
- `meta_purchase_value`
- `meta_cpa`
- `meta_roas`

Supported query params:

- `days`: `1` to `365`, default `7`.
- `level`: `campaign`, `adset`, or `ad`, default `ad`.
- `sort`: `top_spend`, `top_ctr`, `lowest_cpc`, `highest_clicks`, `lowest_meta_cpa`, `highest_meta_purchases`, or `highest_meta_roas`, default `top_spend`.
- `limit`: `1` to `100`, default `20`.

This endpoint is Meta-attributed performance only. No NeiroKid internal purchase, revenue, LTV, renewal, cancel, or cohort attribution is used.

Brain Layer endpoints:

```bash
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/creative/top?days=30&sort=lowest_meta_cpa"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/creative/ideas?days=30&groupBy=hook"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/brain/insights?days=30"
```

Hypothesis Matrix v1 endpoints:

```bash
curl -X POST -H "x-api-key: XXX" -H "content-type: application/json" \
  "http://127.0.0.1:8787/hypotheses/register" \
  --data '{
    "pain": "дитина не слухається",
    "angle": "це не характер, а нервова система",
    "hook": "Я думала, він мене ігнорує...",
    "proof": "історія мами / пояснення через нервову систему",
    "format": "UGC",
    "visual": "мама говорить у камеру",
    "offer": "Нейровправи",
    "cta": "LEARN_MORE",
    "testGoal": "HOOK",
    "status": "TESTING"
  }'

curl -H "x-api-key: XXX" "http://127.0.0.1:8787/hypotheses"
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/hypotheses/H-001"

curl -X POST -H "x-api-key: XXX" -H "content-type: application/json" \
  "http://127.0.0.1:8787/hypotheses/H-001/link-creative" \
  --data '{"creativeId":"NK-2026-001"}'

curl -H "x-api-key: XXX" "http://127.0.0.1:8787/brain/matrix?days=30"
```

Hypothesis Matrix model:

- one hypothesis can have many creatives;
- `status` is lifecycle: `IDEA`, `READY`, `TESTING`, `WINNER`, `LOSER`, `ARCHIVED`;
- `decision` is the current recommendation: `INSUFFICIENT_DATA`, `PROMISING`, `WINNER_CANDIDATE`, `WINNER`, `WEAK_HOOK`, `WEAK_OFFER`, `NO_CONVERSION`, `KILL`, or `SCALE`;
- `testGoal` must be one of `HOOK`, `PAIN`, `ANGLE`, `FORMAT`, `PROOF`, `OFFER`;
- metrics are not stored manually in the matrix. They are calculated through `hypothesis_id -> creative_id -> Meta mapping -> meta_daily_metrics`.

Sync already launched local creatives into the matrix after the Worker has these endpoints deployed:

```bash
npm run brain:sync-launched
```

The sync command scans `creatives/`, reuses existing `creative_registry` rows when available, creates/reuses hypotheses by exact `pain + angle + hook`, and links creatives to hypotheses. It performs zero Meta calls.

Main account historical discovery:

```bash
npm run history:discover-main
npm run history:discover-main -- --date-preset last_90d --limit 50
```

This command is read-only and uses the main report account (`AD_ACCOUNT_MAIN` or `META_AD_ACCOUNT_ID`). It does not write to Meta or `ADS_AGENT_DB`.
It samples ads with `spend > 0`, fetches campaign/adset/ad/creative fields plus ad-level insights, and writes a sanitized local file to:

```text
.tmp/history/main-account-discovery.json
```

Historical discovery is for schema validation only. Do not run a full import until the import schema is reviewed and the user explicitly approves `HISTORY IMPORT APPROVED`.

Brain v1 ranking rules:

- use Meta-attributed CPA when the row has at least `1` Meta purchase;
- otherwise use CTR/CPC as a secondary signal after at least `30` clicks;
- otherwise mark purchase metrics as `null` / insufficient data.

Brain v1 does not use NeiroKid internal purchases, revenue, ROAS, LTV, renewals, cancels, or cohorts.

## Decision Score v1

Decision Score v1 is a read-only scoring layer for Meta-side entities, creatives, and idea groups.

It adds these fields to `/meta/top`, `/creative/top`, `/creative/ideas`, and `/brain/insights`:

- `healthScore` and `healthClass`;
- `decisionLabel`: `SCALE_CANDIDATE`, `WATCH`, `TEST_MORE`, `CUT_CANDIDATE`, or `INSUFFICIENT_DATA`;
- `riskScore` and `riskLevel`;
- `reasons`.

Decision Score v1 uses only stored Meta-side fields:

- spend, impressions, clicks, CTR, CPC, CPM;
- Meta-attributed purchases, CPA, ROAS;
- active days.

It does not use NeiroKid internal purchases, revenue, LTV, renewals, cancels, or cohort attribution.

Default thresholds are code defaults, not required env vars:

- `targetMetaCpaUsd`: `8`;
- `minClicksForDecision`: `30`;
- `minPurchasesForCpaDecision`: `1`;
- `highSpendNoPurchaseUsd`: `10`;
- `lowCtrPercent`: `1.0`.

When Meta purchase data is missing, Decision Score switches to traffic mode and includes `insufficient_purchase_data` in `reasons`.

All labels are recommendations only. They do not create, pause, scale, reduce, update budgets, or execute any Meta mutation.

`/brain/send-telegram` can send read-only Brain sections manually:

- Top scale candidates;
- Watch list;
- Cut candidates;
- Creative risks;
- Next creative ideas.

Cron behavior is unchanged.

## Reusable prompt rules v1

Из внешнего `ai-ads-agent` импортированы только идеи prompts/rules, без копирования runtime-кода и без автоматических действий.

Brain Layer теперь отдает read-only блоки:

- `copywriterPrompts`: reusable prompts для storytelling, expert video, direct offer и reference adaptation;
- `audienceHypotheses`: гипотезы direct interest, adjacent interest, broad Advantage+ и retargeting;
- `nextCreativeIdeas`: следующие creative briefs на основе лучших pain/hook/format сигналов;
- `preflightChecklist`: campaign-manager checklist в `/launches/preview`.

Эти правила используются только как подсказки для отчетов, Brain insights и launch preview. Они не создают, не паузят, не масштабируют, не меняют бюджеты и не выполняют Meta mutations.

Рекомендуемый порядок внедрения:

1. `creative-copywriter`: генерировать новые сценарии из лучших pain/hook/format.
2. `ads-reporter`: показывать понятные русские секции scale/watch/cut/risk/ideas.
3. `targeting-expert`: предлагать аудитории как гипотезы, но не применять их автоматически.

## Creative Intake v2

Creative Intake turns local video files into draft `creative_registry` records.
The user only places videos in `creatives/`; transcript files, YAML files, and manual descriptions are not required.
It does not perform Meta calls, does not change Launcher, and does not inspect video frames in v2.

Supported local structure:

```txt
creatives/
  NK-2026-001.mp4
```

Supported video extensions: `.mp4`, `.mov`, `.m4v`, `.webm`.

Creative Intake v2 pipeline:

1. scan `creatives/`;
2. extract local WAV audio with `ffmpeg`;
3. run local speech-to-text;
4. infer `title`, `hook`, `pain`, `angle`, `format`, `offer`, `cta`, and `language`;
5. calculate `confidenceScore`;
6. show warnings when confidence is low;
7. approve into `creative_registry`.

Required local tools:

- `ffmpeg`;
- either `whisper` CLI, or `whisper.cpp` CLI as `whisper-cli` / `main`.

For `whisper.cpp`, set:

```env
WHISPER_MODEL_PATH=/absolute/path/to/ggml-model.bin
```

If local STT is not configured, preview returns a low-confidence draft and warning instead of asking for transcript files.

Preview draft creative cards:

```bash
npm run creative:intake:preview
npm run creative:intake:preview -- --latest 2
```

Approve one creative into `creative_registry` through the protected Worker API:

```bash
npm run creative:intake:approve -- --creative-id NK-2026-001
```

Creative Intake v2 derives:

- `creativeId` from filename;
- `title`, `hook`, `pain`, `angle`, `format`, `language` from local STT transcript;
- `offer` defaults to `Нейровправи`;
- `cta` defaults to `LEARN_MORE`;
- `status=READY` when confidence is at least `0.5`;
- `status=IDEA` when confidence is low.

Temporary audio/transcript files are written under `.tmp/creative-intake/`, which is ignored by Git.
The CLI reads only files inside `creatives/`. Video files remain ignored by Git.

### One-command safe creative test flow

Use this when you add new videos and want the system to carry them from Brain intake to a PAUSED launch draft.

Preview only, no Worker writes and no Meta calls:

```bash
npm run flow:new-test -- --latest 2
```

Prepare the test, still with zero Meta calls:

```bash
npm run flow:new-test -- --mode prepare --latest 2 --budget-usd 5 --bid-caps 4,5
```

`prepare` does:

1. scan the latest videos in `creatives/`;
2. run Creative Intake v2;
3. register approved creative cards in `creative_registry`;
4. create or reuse a `creative_hypotheses` row for each creative and link it into the Hypothesis Matrix;
5. create a stored launch preview;
6. show which `creativeId` will map to which generated ads.

Source routing:

- `internal_package`: the video has a sibling `.creative.json` sidecar and the flow treats it as the source of truth for title, hook, pain, angle, offer, CTA, and language.
- `external_inferred`: the video has no sidecar, so Creative Intake falls back to local speech-to-text plus heuristic classification.

For both source types, the flow writes baseline matrix fields immediately:

- `textPain`
- `textHook`
- `finalPain`
- `finalHook`
- `visualConcept`

This means a new creative can enter the Brain layer before Meta launch and before any later visual-analysis refinement.

Ad count rule:

```txt
adsToCreate = videos * bidCaps
```

Copy variants are not multiplied into separate ads in the default launcher flow.
For example, `2 videos x 2 bid caps = 4 ads`, not `12 ads`.
The first-priority copy variant is used as the ad creative text in v1; the full copy set remains stored in the launch preview for future copy testing or a later Meta asset-feed mode.

Create the actual draft only after explicit approval:

```bash
FLOW_DRAFT_CREATE_APPROVED=true npm run flow:new-test -- --mode draft --latest 2 --budget-usd 5 --bid-caps 4,5
```

`draft` creates only PAUSED Meta entities. It does not activate campaigns, adsets, or ads.
After each ad is created, the launcher writes `creative_meta_mapping`:

- `creative_id`
- `campaign_id`
- `adset_id`
- `ad_id`
- `meta_video_id`

That mapping is what lets the Brain layer connect future Meta-side performance back to the original creative card.

Create a Bulk Bid Cap launch preview through the API:

```bash
curl -X POST -H "x-api-key: XXX" -H "Content-Type: application/json" \
  "http://127.0.0.1:8787/launches/preview" \
  --data '{
    "account": "test",
    "campaignName": "NeiroKid Test",
    "destinationUrl": "https://mamabezkriku.com/public/vash-profil/",
    "dailyBudgetUsd": 20,
    "bidCapsUsd": [4, 5, 6],
    "creatives": [
      { "name": "NK-2026-001", "filename": "video1.mp4" },
      { "name": "NK-2026-002", "filename": "video2.mp4" }
    ],
    "primaryText": "text",
    "headline": "headline",
    "cta": "LEARN_MORE",
    "status": "PAUSED"
  }'
```

Read a stored launch:

```bash
curl -H "x-api-key: XXX" "http://127.0.0.1:8787/launches/<launchId>"
```

Current preparation note:

```txt
Creating neirokid_ads_agent_db requires a Cloudflare API token with D1 create/edit permissions.
If Wrangler returns Authentication error [code: 10000], update CLOUDFLARE_API_TOKEN permissions and rerun the create command.
```

Optional analytics mapping vars:

```env
ANALYTICS_PURCHASES_TABLE=user_commercial_daily
ANALYTICS_REVENUE_COLUMN=net_revenue
ANALYTICS_PURCHASE_DATE_COLUMN=date
```

Currency and date alignment vars:

```env
META_SPEND_CURRENCY=USD
ANALYTICS_REVENUE_CURRENCY=UAH
REPORT_TIMEZONE=Europe/Bucharest
USD_UAH_RATE=41.5
```

Telegram vars:

```env
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
```

To get `TELEGRAM_CHAT_ID`:

1. Send `/start` to the Telegram bot.
2. Open `https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getUpdates`.
3. Copy `message.chat.id` from the update response.

The agent sends reports as plain text without `parse_mode` to avoid Markdown formatting failures. Long reports are split into chunks of up to 3500 characters.

The MVP report uses blended daily attribution:

- Meta spend is read in the ad account currency, currently USD.
- Analytics revenue is read from `user_commercial_daily` in UAH.
- Spend UAH is calculated as `spend_usd * USD_UAH_RATE`.
- Blended CPA USD is `spend_usd / first_paid`.
- Blended CPA UAH is `spend_uah / first_paid`.
- Blended ROAS is `net_revenue_uah / spend_uah`.

Each daily report now shows two clearly separated summary layers:

- top block: general business/admin metrics:
  - spend USD
  - first purchases
  - blended CPA USD / UAH
  - revenue UAH
  - blended ROAS
- separate Meta account-side attribution block:
  - impressions
  - clicks
  - CTR
  - CPM USD
  - Meta attributed purchases
  - Meta CPA USD
  - Meta purchase value
  - Meta ROAS

This keeps the report readable for both accounts:

- the top block shows business-side blended outcome;
- the Meta block shows account-side attributed purchase efficiency.
- Meta `time_range.since/until` uses the ad account timezone, currently `Europe/Bucharest`.
- Analytics uses `user_commercial_daily.date` for the same `YYYY-MM-DD`.

The current MVP is blended daily reporting, not cohort or LTV attribution:

- `first_paid` is treated as first purchases for the report date.
- `paid`, `renewal`, and `cancel` are operational daily account-level events.
- Renewals and cancels may belong to users acquired on previous dates.
- The MVP does not calculate renewal rate or cancel rate.
- The MVP does not judge traffic quality from renewals or cancels.

The analytics table is inspected for attribution fields:

```txt
utm_campaign, utm_content, utm_source, utm_medium,
campaign_id, adset_id, ad_id,
fbclid, fbc, fbp
```

If these fields are missing, the report explicitly marks attribution as incomplete.

## Report API Auth

`/health` is public.

Report endpoints require `REPORT_API_KEY`:

- `POST /reports/run`
- `POST /reports/send-telegram`
- `GET /reports/latest`
- `GET /reports/:date`
- `GET /meta/top`
- `POST /creative/register`
- `GET /creative/:id`
- `POST /creative/map-meta`
- `GET /creative/top`
- `GET /creative/ideas`
- `GET /brain/insights`
- `POST /launches/preview`
- `GET /launches/:id`

Accepted headers:

```txt
x-api-key: <REPORT_API_KEY>
Authorization: Bearer <REPORT_API_KEY>
```

Responses:

- `401` when `REPORT_API_KEY` is not configured or the request has no key.
- `403` when the request key is wrong.

## Database

`ADS_AGENT_DB` stores only ads-agent data:

- Meta metrics;
- report runs;
- generated reports;
- rule evaluations;
- recommendations;
- logs;
- errors.
- creative launch plans and action logs.
- creative registry, creative-to-Meta mapping, and Brain Layer read models.

The agent never writes to `ANALYTICS_DB`.

## Bulk Bid Cap Launcher

The launcher is split into two parts:

- Cloudflare Worker: preview, launch plan storage, history, action logs, API.
- Local Node.js CLI: reads local videos, uploads videos to Meta, creates PAUSED draft campaign/adsets/ads.

The main NeiroKid app is not involved.

Default safety flags:

```env
CREATIVE_LAUNCH_ENABLED=false
CREATIVE_LAUNCH_DRY_RUN=true
```

`AGENT_MODE=report_only` remains unchanged for reports.

Launch plans must use a non-main launch account such as `test`, `scale1`, or `scale2`.
`account=main` is reports only and is rejected for creative launches.
If `account` is omitted in a launch plan, the Worker uses `test`.

Create `launch.yaml` from `launch.example.yaml`:

```yaml
account: test
campaignName: NeiroKid Test June
websiteUrl: https://mamabezkriku.com/public/vash-profil/
budgetUsd: 20
bidCapsUsd:
  - 4
  - 5
  - 6
  - 7
  - 8
headline: NeiroKid
primaryText: |
  Текст объявления
videos:
  - video1.mp4
  - video2.mp4
  - video3.mp4
cta: LEARN_MORE
```

If `variants` are not provided, the launcher uses the default first-test copy set:

1. `behavior`
   - headline: `Менше істерик. Більше спокою.`
   - description: `Вправи для нервової системи дитини`
   - priority: `1`
2. `mom_result`
   - headline: `10 хвилин на день, які змінюють поведінку`
   - description: `Персональні нейровправи для дітей 3–12 років`
   - priority: `2`
3. `concentration`
   - headline: `Ваша дитина швидко відволікається?`
   - description: `Нейроігри для концентрації та уваги`
   - priority: `3`

Default rule: copy variants do not create extra ads.
Each generated ad uses the first-priority variant as its active copy, while all variants remain stored in the preview.

This keeps the first creative test focused on creative idea and bid cap:

```txt
adsToCreate = creatives * bidCaps
```

Do not switch back to separate-ads behavior unless the explicit goal is a copy matrix test.

Local launch media must be placed under:

```txt
/Users/mister/Documents/neirokid-ads-agent/creatives
```

Supported inputs:

```txt
creatives/
  video1.mp4              # one video ad
  static1.jpg             # one static image ad
  carousel-evening/
    01.jpg
    02.jpg
    03.jpg                # one carousel ad
```

Files outside this directory are rejected before any Meta write calls. Carousel folders must contain 2-10 JPG/PNG/WEBP slides. The `creatives/` directory is ignored by Git except for `.gitkeep`.
`launch.yaml` is ignored by Git; `launch.example.yaml` is tracked.

For carousel launch configs, use `carousels:` alongside or instead of `videos:`:

```yaml
account: test
campaignName: IG Carousel Brain Test Top 5
websiteUrl: https://mamabezkriku.com/public/vash-profil/
budgetUsd: 15
bidCapsUsd:
  - 5
headline: NeiroKid
primaryText: |
  Пройдіть коротке опитування та отримайте вправи саме для вашої дитини.
carousels:
  - carousel-evening
  - carousel-body-first
cta: LEARN_MORE
```

Brain can prepare carousel folders from the Instagram candidate shortlist and choose up to 10 slides per carousel:

```bash
npm run carousel:select-slides -- --limit 5 --maxSlides 10
```

The selector reads:

```txt
/Users/mister/Desktop/instagram_carousels_paid_test_candidates
```

It writes selected carousel folders into:

```txt
/Users/mister/Documents/neirokid-ads-agent/creatives
```

Each prepared folder includes `slide_selection.json` and `slide_selection.md`. The selector preserves the first hook slide, then prioritizes problem, reframe, proof, mechanism, solution, offer, and CTA slides while keeping the final order stable.

Preview from `launch.yaml`:

```bash
npm run launch:preview -- --config launch.yaml
```

Create a draft locally:

```bash
npm run launch:create-draft -- --config launch.yaml
npm run launch:create-draft -- --launch-id <launchId>
```

For local testing against `wrangler dev`, override the Worker URL:

```bash
WORKER_URL=http://127.0.0.1:8787 npm run launch:preview -- --config launch.yaml
WORKER_URL=http://127.0.0.1:8787 npm run launch:create-draft -- --launch-id <launchId>
```

Required local env vars for actual Meta draft creation:

```env
CREATIVE_LAUNCH_ENABLED=true
CREATIVE_LAUNCH_DRY_RUN=false
AD_ACCOUNT_TEST=
META_MANAGEMENT_ACCESS_TOKEN=
META_PAGE_ID=
META_PIXEL_ID=
META_TARGETING_JSON=
```

Optional Meta launch defaults:

```env
META_OBJECTIVE=OUTCOME_SALES
META_BID_STRATEGY=LOWEST_COST_WITH_BID_CAP
META_OPTIMIZATION_GOAL=OFFSITE_CONVERSIONS
META_BILLING_EVENT=IMPRESSIONS
META_CONVERSION_EVENT=Purchase
```

`META_MANAGEMENT_ACCESS_TOKEN` must be separate from the reporting token and must have `ads_management`.

Before any Meta write call, the CLI validates:

- launch status is `PREVIEWED` or `DRAFT_FAILED`;
- launch account exists in `AD_ACCOUNT_<ACCOUNT>`;
- `CREATIVE_LAUNCH_ENABLED=true`;
- required Meta env vars are present: `AD_ACCOUNT_TEST`, `META_MANAGEMENT_ACCESS_TOKEN`, `META_PAGE_ID`, `META_PIXEL_ID`, `META_TARGETING_JSON`;
- `META_TARGETING_JSON` is valid JSON;
- all creative files/folders exist inside `creatives/`;
- carousel folders contain 2-10 image slides.

If any validation fails, Meta calls = 0.

The CLI only creates new entities:

- upload video or image assets;
- create campaign with `status=PAUSED`;
- create adsets with `status=PAUSED`;
- create video, static image, or carousel ad creatives;
- create ads with `status=PAUSED`.

It never updates, pauses, activates, deletes, or changes budgets on existing Meta entities.

Budgets and bid caps are converted to Meta minor units:

```txt
20 USD -> 2000
4 USD -> 400
```

On partial failure, the CLI does not delete anything automatically. It stores `DRAFT_FAILED`, the safe error message, and all completed action logs.

### Bid Cap vs Max Value matching rule

When we need to answer:

- which active `bid cap` ads already have delivery;
- which of them were later moved into `max value`;
- which `bid cap` creatives are still not represented in `max value`;

use a read-only Meta query and match by creative asset identifiers, not by ad names alone.

Safe query rule:

1. Read all ads from the target ad account with:
   - `id`
   - `name`
   - `effective_status`
   - `campaign{id,name,effective_status}`
   - `adset{id,name,effective_status,bid_strategy,optimization_goal}`
   - `creative{id,effective_object_story_id,object_story_id}`
2. Classify launch mode by names:
   - `max_value` if `campaign/adset/ad name` contains `max value` or `maxvalue`
   - `bid_cap` if `campaign/adset/ad name` contains `bidcap` or `bid cap`
3. For active `bid cap` ads, compare them against all `max value` ads only by:
   - `creative.id`
   - `creative.effective_object_story_id`
   - `creative.object_story_id`
4. Do **not** use broad keys such as:
   - `page_id`
   - destination URL
   - CTA link
   - image hash across unrelated creatives
5. Mark a `bid cap` creative as transferred to `max value` only if at least one of the strict identifiers above matches.

Interpretation rule:

- `name match` alone is not enough
- `creative_id/story_id match` is enough
- if there is no strict asset match, treat the `bid cap` creative as **not transferred**

This rule keeps the answer safe for media-buying decisions and avoids false positives from shared page IDs or shared landing URLs.

Reuse rule for strategy transfer:

- if a creative already exists in the same Meta ad account and the task is to move or duplicate the winner from `bid cap` into `max value`, reuse the existing Meta `creative_id`;
- do **not** re-upload the local video, image, or carousel slides when the existing Meta creative is already suitable for the new launch;
- preferred order:
  1. reuse existing Meta `creative_id`;
  2. if unavailable, reuse strict story/post identifiers;
  3. only if there is no reusable Meta asset, fall back to local upload.

This avoids duplicate assets, keeps comparisons cleaner across strategies, and prevents unnecessary media churn inside the ad account.

## Cron

Daily Telegram report delivery is enabled only on `neirokid-ads-agent-worker`.

The main NeiroKid app and workers do not participate in this cron.

```toml
[triggers]
crons = ["30 4 * * *", "30 5 * * *"]
```

Cloudflare cron runs in UTC. Two triggers cover daylight saving time for `Europe/Bucharest`.
The scheduled handler checks that local time in `REPORT_TIMEZONE` is exactly `07:30` before sending.

Behavior:

- send time: `07:30 Europe/Bucharest`;
- report date: yesterday in `REPORT_TIMEZONE`;
- mode: `report_only` only;
- flow: generate blended daily report, save to `ADS_AGENT_DB`, send to Telegram;
- no HTTP call to `/reports/send-telegram` and no `REPORT_API_KEY` for the internal cron path;
- no Meta write/mutation actions.

Required Cloudflare secrets:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler secret put META_ACCESS_TOKEN
npx wrangler secret put REPORT_API_KEY
```

`REPORT_API_KEY` is required only for manual HTTP report endpoints.
`TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are required for cron delivery.

If Telegram is not configured, the worker logs an error and skips delivery without crashing.
If Meta or analytics are temporarily unavailable, the worker logs the error and does not send an empty report.

Manual scheduled test locally:

```bash
npm run report:run
```

## Modes

Supported config values:

- `report_only` - implemented and default;
- `approval_required` - reserved for future use;
- `limited_autopilot` - reserved for future use.

Any Meta Ads mutation attempt must fail with:

```txt
Action executor disabled in report_only mode
```
