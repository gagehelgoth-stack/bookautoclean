# Handoff

Read this first. Update it in every pull request. This file is public: no secrets or private details.

## In progress
| Task | Who | Branch or issue |
|---|---|---|
| Team setup: shared rules, handoff, issue templates | Claude (mcconnellentllc-cloud) | `claude/team-setup` |

## Next
1. Create `main`, make it the default branch, and point GitHub Pages and Render at it. Needs the repo owner. Then update the live branch name in `CLAUDE.md`.
2. Protect `main`: require a pull request and one approval. Needs the repo owner.
3. Upgrade Mongoose from 8 to 9 and test against a real test database.
4. Update `README.md` and `server/README.md`, which still describe finished work as planned.

## Decisions needed
- **Booking commission:** the READMEs describe a commission per booking, but the code takes none and customers pay detailers directly. Which is right?

## Done
- 2026-12-27: Tests run on the live branch: 69 of 69 passed. The database is replaced in these tests.
