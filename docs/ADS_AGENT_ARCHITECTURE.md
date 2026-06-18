# NeiroKid Ads Agent Architecture

This document is the operating map for advertising-related agents.

All advertising work must live in this project:

```txt
/Users/mister/Documents/neirokid-ads-agent
```

The main NeiroKid app is isolated:

```txt
/Users/mister/Documents/New project
```

Do not put Meta Ads code, launcher code, ad analytics, creative intelligence, or campaign automation into the main NeiroKid project.

## System Layers

```txt
Observer
  - reports
  - Meta insights storage
  - Telegram daily reports

Executor
  - launch preview
  - video upload
  - PAUSED campaign/adset/ad creation
  - explicit activation only

Brain
  - creative registry
  - creative-to-Meta mapping
  - creative and idea performance
  - recommendations
```

## Project Layout

```txt
neirokid-ads-agent/
  backend/
    src/
      config/
      meta/
      analytics/
      attribution/
      metrics/
      rules/
      reports/
      jobs/
      launches/
      db/
  scripts/
    creative-intake.mjs
    flow-new-test.mjs
    launch-preview.mjs
    launcher-create-draft.mjs
    send-telegram-report.sh
  migrations/
  creatives/
  docs/
  wrangler.toml
  .env.example
  .dev.vars
  AGENTS.md
  README.md
```

`creatives/` contains local launch media. Supported inputs:

```txt
creatives/
  video.mp4                  # one video ad
  static.jpg                 # one static image ad
  carousel-name/             # one carousel ad
    01.jpg
    02.jpg
    03.jpg
```

Media files and carousel folders are ignored by Git.

## Production Worker

Worker name:

```txt
neirokid-ads-agent-worker
```

Production URL:

```txt
https://neirokid-ads-agent-worker.nivkger49.workers.dev
```

Public endpoint:

```txt
GET /health
```

Protected endpoints require `REPORT_API_KEY` through either:

```txt
x-api-key: <REPORT_API_KEY>
Authorization: Bearer <REPORT_API_KEY>
```

Protected endpoint groups:

```txt
/reports/*
/meta/top
/creative/*
/brain/*
/launches/*
```

## Databases

### ADS_AGENT_DB

Cloudflare D1 binding:

```txt
ADS_AGENT_DB
```

Database name:

```txt
neirokid_ads_agent_db
```

Owns Ads Agent state:

```txt
report_runs
daily_reports
meta_daily_metrics
rule_evaluations
agent_logs
creative_registry
creative_meta_mapping
creative_launches
creative_launch_actions
```

Important tables:

```txt
meta_daily_metrics
  Stores daily Meta-side campaign/adset/ad metrics.
  Includes spend, impressions, clicks, CTR, CPC, CPM, and Meta-attributed purchase fields when available.

creative_registry
  Stores creative cards: hook, pain, angle, format, offer, CTA, language, source file, status.

creative_meta_mapping
  Links creative_id to Meta campaign_id, adset_id, ad_id, and meta_video_id.

creative_launches
  Stores launch plans and preview payloads.

creative_launch_actions
  Stores execution logs for video upload, campaign creation, adset creation, ad creative creation, ad creation, and mapping.
```

### ANALYTICS_DB

Cloudflare D1 binding:

```txt
ANALYTICS_DB
```

Database name:

```txt
neirokid-analytics
```

Read-only source for blended daily reporting. The agent must not write to this database.

Primary table:

```txt
user_commercial_daily
```

Current analytics fields used:

```txt
date
first_paid
paid
renewal
cancel
net_revenue
gross_revenue
```

Analytics revenue is UAH. Meta spend is USD. Reports convert spend through `USD_UAH_RATE`.

## Meta Accounts

Main report account:

```txt
AD_ACCOUNT_MAIN / META_AD_ACCOUNT_ID
act_1111692374100894
```

Test launch account:

```txt
AD_ACCOUNT_TEST / META_LAUNCH_AD_ACCOUNT_ID
act_1753035818585836
```

Reports can target either account:

```txt
POST /reports/run?account=main
POST /reports/run?account=test
GET /reports/latest?account=main
GET /reports/latest?account=test
GET /meta/top?account=main
GET /meta/top?account=test
```

Stored Meta rows must keep `account_id`, so main and test metrics do not mix.

## Cron

Cloudflare cron belongs only to `neirokid-ads-agent-worker`.

Configured triggers:

```txt
30 4 * * *
30 5 * * *
```

The scheduled handler checks local time and only sends at:

```txt
07:30 Europe/Bucharest
```

Scheduled report accounts:

```txt
SCHEDULED_REPORT_ACCOUNTS=main,test
```

Cron sends separate Telegram reports per account.

## Creative Intake Flow

User action:

```txt
Put video files in creatives/
```

Agent flow:

```txt
video file
  -> local speech-to-text or manual voiceover brief
  -> creative card
  -> creative_registry
```

Creative card fields:

```txt
creative_id
title
hook
pain
angle
format
offer
cta
language
notes
source_file
status
```

Statuses:

```txt
IDEA
READY
TESTING
WINNER
LOSER
ARCHIVED
```

## Launch Flow

Safe prepare flow:

```txt
creatives/
  -> Creative Intake
  -> creative_registry
  -> launch preview
  -> stop before Meta write
```

Draft creation flow:

```txt
CREATIVE DRAFT CREATE APPROVED
  -> upload video
  -> create campaign PAUSED
  -> create adsets PAUSED
  -> create ad creatives
  -> create ads PAUSED
  -> write creative_meta_mapping
```

Activation flow:

```txt
ACTIVE APPROVED
or direct user command: "включай"
  -> activate only the campaign/adsets/ads from the current approved launch
```

Do not activate unrelated campaigns.

## Ad Count Rule

Default creative-test formula:

```txt
adsToCreate = videos * bidCaps
```

Copy variants do not multiply ads by default.

Example:

```txt
2 videos * 2 bid caps = 4 ads
```

Not:

```txt
2 videos * 2 bid caps * 3 copy variants = 12 ads
```

Current default:

```txt
COPY_VARIANT_MODE=single_best
```

The first-priority copy is used for the ad creative. Other copy ideas may be stored for future tests.

## Standard Destination URL

All campaigns must point to:

```txt
https://mamabezkriku.com/public/vash-profil/
```

UTM parameters are added automatically.

## Current Audience Standard

Launch targeting uses `META_TARGETING_JSON`.

Current audience concept:

```txt
Countries:
  Germany, Spain, United Kingdom, Poland, Romania, Ukraine

Age:
  24-45

Language:
  Ukrainian

Detailed targeting:
  Montessori education
  Parents with pre-schoolers (3-5 years)
  Parents with primary school-age children (6-8 years)
```

## Safety Rules

Default mode:

```txt
AGENT_MODE=report_only
```

Secrets must never be printed:

```txt
META_ACCESS_TOKEN
META_MANAGEMENT_ACCESS_TOKEN
REPORT_API_KEY
TELEGRAM_BOT_TOKEN
TELEGRAM_CHAT_ID
.dev.vars
```

No deploy without:

```txt
DEPLOY APPROVED
```

No commit without explicit confirmation.

Before commit:

```bash
npm run typecheck
git status
```

## Attribution Rules

Current internal analytics attribution is blended daily unless campaign/adset/ad identifiers exist in analytics.

Required warning:

```txt
Attribution mode: blended daily.
```

Brain decisions must not use NeiroKid internal LTV, renewal, cancel, retention, or cohort quality until a real attribution pipeline exists.

Brain may use Meta-attributed purchase metrics when Meta Insights returns them, but label them clearly:

```txt
Meta-attributed performance only.
```

## Agent Routing Rule

If a user asks about:

```txt
ads
Meta Ads
campaigns
adsets
ads
bid caps
creative testing
creative intake
Brain
media buyer
Telegram ad reports
ad spend
CPA
CTR
CPC
CPM
ROAS from Meta
```

then work in:

```txt
/Users/mister/Documents/neirokid-ads-agent
```

Do not work in:

```txt
/Users/mister/Documents/New project
```

unless the user explicitly asks for read-only product or analytics audit.
