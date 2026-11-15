# CLAUDE.md

## What this project is
A private Claude custom connector: a remote MCP server on Cloudflare Workers that lets Claude manage one GitHub account (list, create and read repos, write files in one commit, and set up new projects). For the owner's use only.

## Standing rules
1. All prompts, phases, plans and tracking live in `_INSTRUCTIONS/`. Read the current phase file before doing anything.
2. Update the current phase file (Status, Decisions made, Progress log, Open issues, Next steps) after planning, after each build step, and at the end.
3. Never delete repos or files. No force pushes. Never touch repos the owner did not ask about.
4. Only the allowlisted GitHub account may use the connector.
5. Secrets are never committed. They live in the Cloudflare dashboard (production) or `.dev.vars` (local, git ignored).
6. Stay within the free plans of Cloudflare Workers and the GitHub API.
7. Simple, well commented code. Ask before adding anything beyond the agreed scope.
8. No em dashes or en dashes anywhere in code, comments or docs.
9. The owner is not a backend developer: explain in plain language.

## Current phase
Phase 1B: code built and tested locally. Waiting for the owner to test with a real GitHub login, then deploy. See `_INSTRUCTIONS/PHASE1.md`.
