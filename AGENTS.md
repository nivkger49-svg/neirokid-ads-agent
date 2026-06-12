# NeiroKid Ads Agent Rules

1. Work only in:

   `/Users/mister/Documents/neirokid-ads-agent`

2. Never touch:

   `/Users/mister/Documents/New project`

3. Do not deploy without the explicit command:

   `DEPLOY APPROVED`

4. Do not perform Meta mutations:

   - pause
   - create
   - update
   - delete
   - budget changes

   Only read-only requests are allowed.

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
