# NeiroKid Ads Agent Rules

Architecture reference:

`/Users/mister/Documents/neirokid-ads-agent/docs/ADS_AGENT_ARCHITECTURE.md`

Read the architecture reference before changing ads architecture, launch flow, reporting flow, cron behavior, creative registry, creative mapping, or Brain Layer logic.

## Advertising Ownership Rule

All work related to advertising, Meta Ads, creative testing, media buying, campaign launch, bid caps, ad reports, Telegram ad reports, creative intelligence, Brain Layer, and ad performance analysis belongs in this repository:

`/Users/mister/Documents/neirokid-ads-agent`

Agents must not implement advertising logic, Meta Ads API calls, campaign launch logic, ad analytics, creative registry, creative mapping, or media-buyer automation in the main NeiroKid project:

`/Users/mister/Documents/New project`

The main NeiroKid project may only be used as a read-only product/analytics source when explicitly needed. It must not receive ads-agent code, Meta tokens, launcher scripts, campaign rules, or creative-intelligence state.

## Git Remote Rule

This project has its own GitHub repository:

`https://github.com/nivkger49-svg/neirokid-ads-agent.git`

Push Ads Agent code only to this repository, on the `main` branch unless the user explicitly asks for another branch.

Before any push:

- confirm the current git root is `/Users/mister/Documents/neirokid-ads-agent`;
- confirm `origin` points to `https://github.com/nivkger49-svg/neirokid-ads-agent.git`;
- run `npm run typecheck`;
- run `git status`;
- ensure `.dev.vars`, tokens, local media, and `launch.yaml` are not tracked;
- do not push anything from `/Users/mister/Documents/New project`.

1. Work only in:

   `/Users/mister/Documents/neirokid-ads-agent`

2. Never touch:

   `/Users/mister/Documents/New project`

3. Do not deploy without the explicit command:

   `DEPLOY APPROVED`

4. Meta API safety:

   Default mode is read-only. Do not perform Meta mutations unless the user gives an explicit approval command for that operation.

   Allowed approval commands:

   - `CREATIVE DRAFT CREATE APPROVED`
     - may upload new videos;
     - may create new campaign/adsets/ad creatives/ads;
     - all created entities must start as `PAUSED`;
     - must not edit existing campaigns/adsets/ads.

   - `ACTIVE APPROVED` or a direct user command such as "включай"
     - may activate only the campaign/adsets/ads created by the current approved launch;
     - must not change budgets;
     - must not touch unrelated existing entities.

   Forbidden without explicit approval:

   - pause
   - create
   - update
   - delete
   - budget changes

   Budget changes are always forbidden unless the user explicitly approves the exact budget change.

5. Do not print:

   - `META_ACCESS_TOKEN`
   - secrets
   - `.dev.vars`

6. Before any commit:

   - run `npm run typecheck`
   - run `git status`

7. Do not commit without confirmation.

8. Default mode:

   `AGENT_MODE=report_only`

9. Main analytics source:

   `user_commercial_daily`

10. Revenue is UAH. Spend is USD.

    Always convert through `USD_UAH_RATE`.

11. Do not make conclusions about:

    - LTV
    - retention
    - cohort quality
    - campaign CPA

    until attribution exists.

12. Always show the warning:

    `Attribution mode: blended daily.`

13. Describe any architecture change before making it.

14. Manual Telegram report send:

    When the user asks to send a report (for example: "пришли отчет", "send report", "тестовая отправка"):

    - worker URL: read `workerUrl` from `ops.json`;
    - API key: read `REPORT_API_KEY` from `.dev.vars` (never print it);
    - endpoint: `POST /reports/send-telegram`;
    - date: use the user-provided `YYYY-MM-DD`, otherwise yesterday in `Europe/Bucharest`;
    - preferred command: `./scripts/send-telegram-report.sh [YYYY-MM-DD]`;
    - do not change `AGENT_MODE`;
    - do not perform Meta mutations.

    If production returns `403 Invalid report API key`, sync the secret once:

    ```bash
    printf '%s' "$(grep '^REPORT_API_KEY=' .dev.vars | cut -d= -f2-)" | npx wrangler secret put REPORT_API_KEY
    ```
