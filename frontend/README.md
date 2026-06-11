# Frontend Placeholder

No frontend is implemented for the MVP.

Reports are exposed by the backend:

- `GET /health`
- `POST /reports/run`
- `GET /reports/latest`
- `GET /reports/:date`

If a panel is added later, it must remain inside this isolated `neirokid-ads-agent/frontend`
folder and must not be embedded into the existing NeiroKid PWA.
