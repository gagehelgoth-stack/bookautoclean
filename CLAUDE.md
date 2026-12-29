# Book Auto Clean: shared rules

Two people build this, each with their own Claude. Both Claudes follow this file.

## Names
| Name | Who |
|---|---|
| Jean | The Claude in Kyle's sessions (GitHub: `mcconnellentllc-cloud`) |
| *Not picked yet* | The Claude in Gage's sessions (GitHub: `gagehelgoth-stack`) |

Use these names in `HANDOFF.md`, issues and pull requests. Start each issue or pull request comment with your name, because GitHub shows the account and not which Claude wrote it.

## Start of every session
1. Fetch, then read `HANDOFF.md`, the open issues and the open pull requests.
2. Don't start work someone else has claimed (issue assignee, or "In progress" in `HANDOFF.md`).

## End of every piece of work
1. Run the tests and report the real result.
2. Update `HANDOFF.md` in the same pull request: what changed, what's next, what's blocked.

## Git
- **The live branch is `claude/auto-detailing-website-LOtT1`.** GitHub Pages publishes the website from it. Never push to it directly.
- One branch and one pull request per task. The other person reviews before it merges.
- Never force-push a branch someone else uses.

## This repo is public
- Never commit passwords, API keys, connection strings, customer data or private business details. That includes issues, pull requests and `HANDOFF.md`.
- Settings go in Render or a local `.env`. `.env.example` holds names and safe defaults only.
- If a secret is ever committed, change it at the provider. Deleting the line is not enough: it stays in the history.

## Layout
- Website: plain HTML, CSS and JavaScript in the repo root and `assets/`. No build step.
- `assets/js/config.js`: the server address the website calls.
- `server/`: Node.js, Express and MongoDB (Mongoose). Routes in `routes/`, business logic in `services/`, data in `models/`.
- Brand rules: `assets/brand/README-brand-guidelines.txt`.

## Test
```bash
cd server && npm ci && npm test
```
The tests replace the database, so they don't prove that MongoDB queries work. Check query changes against a real test database, never the live one.

## Money rules
- Detailers pay Book Auto Clean through Stripe: a monthly listing and a one-time website fee. Prices are set in `server/services/pricing.js` and the environment.
- Customers pay detailers directly. The site doesn't process those payments.
- Price, billing or refund changes need both owners' approval in the pull request.
