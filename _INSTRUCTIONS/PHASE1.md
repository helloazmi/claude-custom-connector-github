# PHASE 1: GitHub custom connector for Claude

## Status
Phase 1A done. Phase 1B code **built and tested locally, including a real GitHub login** (Part A done). Deployed and connected in Claude (Parts B and C done). Remaining: owner runs the post deploy checklist, ending with the voice test. See Next steps.

Last updated: 2026-11-15

---

## The prompt (verbatim)

Build me a private custom connector for Claude: a remote MCP server on Cloudflare Workers that lets Claude manage my GitHub account. For my own use only. I'm not a backend developer, so explain things in plain language.

HOW I WILL DEPLOY IT
1. You build it here in this folder.
2. I push it to my private GitHub repo called github-connector.
3. I connect that repo to Cloudflare Workers (Workers Builds, Git integration), so every push to main deploys automatically.
4. Secrets are set in the Cloudflare dashboard, never in the repo.
5. I add the Worker URL in Claude settings as a custom connector.
Make sure the project works with this exact flow, including wrangler config that Workers Builds picks up.

PROJECT TRACKING (DO THIS FIRST)
1. Create _INSTRUCTIONS in the project root for all prompts, phases and tracking.
2. Create _INSTRUCTIONS/PHASE1.md with this full prompt plus sections: Status, Decisions made, Progress log, Open issues, Next steps. Keep it updated after planning, after each build step, and at the end.
3. Create a short CLAUDE.md in the root: what the project is, standing rules, current phase, and that all instructions live in _INSTRUCTIONS.
4. .gitignore must exclude secrets (.env, .dev.vars, tokens) and node_modules.

PHASE 1A: PLAN AND TEACH ME FIRST, DON'T CODE YET
1. Explain what a remote MCP server is and how Claude custom connectors talk to it.
2. Research the current recommended way to build a remote MCP server on Cloudflare Workers with authentication that works with Claude custom connectors (check Cloudflare's official docs and templates, for example their remote MCP server with GitHub OAuth template).
3. Authentication: recommend the safest simple option. Preferred: I log in with GitHub through OAuth when adding the connector, and only my GitHub username is allowed (hard coded allowlist). Explain whether it uses the OAuth login token or a fine grained personal access token for GitHub API calls, which scopes are needed, and keep them minimal.
4. List exactly what I need to create: GitHub OAuth app (callback URL), KV namespace or other Cloudflare resources, and every secret name, with where to set each one.
5. Give me the step by step from empty repo to working connector in Claude.
Save the plan in PHASE1.md and wait for my approval before building.

PHASE 1B: BUILD

TOOLS THE CONNECTOR EXPOSES (clear names and descriptions so Claude picks them correctly)
1. list_repos: list my repos.
2. create_repo: create a repo, private by default, with name and description.
3. list_files: list files and folders in a repo path.
4. read_file: read a file from a repo.
5. write_files: create or update one or several files in a single commit, with a commit message.
6. setup_project (main shortcut): given a project name, a short description and the full prompt text from a Trello card, create a private repo and add in one commit:
   a. CLAUDE.md in the root: what the project is, standing rules, current phase, pointer to _INSTRUCTIONS.
   b. _INSTRUCTIONS/PHASE1.md (plus PHASE2.md etc. if the prompt has more phases, split on the "PROMPT: PHASE" headings), each with the prompt plus Status, Decisions made, Progress log, Open issues, Next steps.
   c. A .gitignore fitting the project, always excluding big media (video, audio, models) and secrets.
   d. A short README.
   Return the repo URL.

RULES
1. Never delete repos or files. No force pushes. No changes to repos I didn't ask about.
2. Reject everyone except my allowlisted GitHub account.
3. Clear error messages Claude can relay to me (name taken, not logged in, missing permission, rate limit).
4. Stay within free plans: Cloudflare Workers free and the free GitHub API.

TESTING
1. Test locally with wrangler dev and the MCP Inspector before I push.
2. Give me a short checklist to test after deploy, ending with a voice test from the Claude app.

DELIVERABLES
1. Working MCP server code, wrangler config, package.json.
2. README: the full setup steps in order, secrets table, how to rotate tokens, how to add the connector in Claude, how to test.
3. _INSTRUCTIONS/PHASE1.md kept up to date through to done, root CLAUDE.md, .gitignore.
4. Simple, well commented code. Ask before adding anything beyond this scope.

Do not use em dashes or en dashes anywhere in code, comments or docs.

---

## The plan (Phase 1A)

### 1. What a remote MCP server is, in plain language

**MCP (Model Context Protocol)** is a standard "plug" that lets Claude use outside tools. An MCP server is a small program that says to Claude: "here is a list of tools I offer, with a name, a description, and the inputs each one needs." When you ask Claude something, Claude reads those descriptions, decides a tool fits, and asks the server to run it. The server does the work (here: calls GitHub) and sends back the result as text.

**Remote** means the server lives on the internet at a URL (here: on Cloudflare Workers), not on your laptop. That is why it works from the Claude website, the desktop app and the phone app, including voice mode.

**How a Claude custom connector talks to it:**
1. You paste the server URL (ending in `/mcp`) into Claude settings as a custom connector.
2. Claude knocks on the door. The server answers "you need to log in" and points Claude to its login page. This is standard OAuth, the same "Sign in with..." flow you see on many websites.
3. Claude registers itself with the server automatically (no client ID for you to copy), then opens a browser window.
4. You see a small "allow Claude to access this connector?" page, click Approve, and get sent to GitHub to log in and approve the app.
5. GitHub sends you back to the Worker. The Worker checks your GitHub username against the allowlist. If it is not you, it stops right there.
6. The Worker hands Claude its own access token (not your GitHub token). From then on, every tool call Claude makes carries that token, and the Worker knows it is you.
7. Your GitHub token stays inside the Worker, encrypted. Claude never sees it.

Think of the Worker as a doorman: Claude only gets a visitor badge from the doorman, and only the doorman holds the key to your GitHub.

### 2. Research: current recommended approach (checked 2026-11-15)

Sources: Cloudflare docs "Build a remote MCP server" and "Authorization" pages, the `cloudflare/ai` repo demo `demos/remote-mcp-github-oauth`, and the `workers-oauth-provider` docs (upstream sign in, 1.x migration guide).

Findings:
* Cloudflare's official GitHub OAuth template is a **single Worker** that does both jobs: it is the login server and the MCP server. It uses:
  * `@cloudflare/workers-oauth-provider` (v1.x) with the `OAuthProvider` class. This library implements all the OAuth plumbing Claude expects (discovery, automatic client registration, tokens, PKCE).
  * `createMcpHandler` from the `agents` package plus `McpServer` from `@modelcontextprotocol/server` for the tools. This is stateless, so **no Durable Objects are needed**.
  * One KV namespace (`OAUTH_KV`) where the library stores login grants and tokens (encrypted).
  * Hono (a tiny web router) for the `/authorize` and `/callback` pages.
* Workers OAuth Provider v1 (Oct 2026) also offers a "split" design (separate login Worker and MCP Worker joined by a service binding). That is aimed at teams running several MCP servers. For one private connector it means two Workers, two repos or a monorepo, and more setup. **The single Worker `OAuthProvider` form is still supported and is what the official GitHub template uses.**
* v1 adds library helpers for the consent page and the GitHub round trip (`beginConsent`, `approveConsent`, `beginUpstream`, `finishUpstream`). These replace about 600 lines of hand written cookie and CSRF code in the template. I will use them so our code stays small.
* v1 requires `resourceMetadata.resource` to be set to the exact URL Claude connects to (`https://<worker>.<subdomain>.workers.dev/mcp`). We keep it in a `vars` entry in `wrangler.jsonc`.
* Workers Builds runs `npx wrangler deploy` from the repo root, reads `wrangler.jsonc`, and requires the `name` in it to match the Worker name in the dashboard. Runtime secrets are set under the Worker's **Settings > Variables & Secrets**, not under build variables.

### 3. Authentication recommendation

**Recommended: GitHub OAuth login + hard coded allowlist + the OAuth login token for API calls.**

How it works:
* When you add the connector, you log in with GitHub (OAuth App).
* In the `/callback` step the Worker asks GitHub "who is this?" and compares the username to a hard coded list containing only your username. Anyone else gets a clear "this connector is private" page and **no token is issued**. As a second lock, every tool call checks the username again.
* The GitHub token from that same login is kept (encrypted) inside the connector's grant and used for the GitHub API calls.

**Why the OAuth login token and not a fine grained personal access token (PAT):**

| | OAuth login token (recommended) | Fine grained PAT |
|---|---|---|
| Extra secret to store | None | One more secret in Cloudflare |
| Can it delete repos? | **No.** Deleting a repo needs the separate `delete_repo` scope, which we never ask for. | **Yes.** Creating repos needs "Administration: write", which also allows deleting them. |
| Expiry and rotation | Does not expire unless unused for a year. Revoke any time in GitHub settings. | Expires (you pick up to a year), then the connector breaks until you paste a new one. |
| Narrowness | `repo` scope covers all your repos | Can be limited per repo, but `create_repo` and `setup_project` need "All repositories" anyway, so no real gain here |

**Scopes requested from GitHub: `repo` only.** (`repo` also lets the Worker read your basic profile, which is all it needs to check your username. No `delete_repo`, no `admin:org`, no `workflow`, no `user` write.)

Honest caveat: `repo` is broad. It gives read and write on all your repos, public and private. GitHub OAuth Apps have no narrower scope that can create and write to private repos. The real protections are: the code has no delete or force push functions at all, GitHub itself refuses deletes without `delete_repo`, and only you can log in. (A GitHub App would allow finer permissions, but it is a lot more setup and its write permission also allows deleting repos, so it is not safer for this use. Not recommended.)

Note on workflows: without the `workflow` scope, GitHub will refuse writes to files inside `.github/workflows/`. That is a safety bonus. The tool will say so clearly if you try.

### 4. What you need to create

**A. Two GitHub OAuth Apps** (GitHub > Settings > Developer settings > OAuth Apps > New OAuth App). One for production, one for local testing, because each OAuth App has one callback URL.

| App | Homepage URL | Authorization callback URL |
|---|---|---|
| `github-connector` (production) | `https://github-connector.<your-subdomain>.workers.dev` | `https://github-connector.<your-subdomain>.workers.dev/callback` |
| `github-connector-local` (testing) | `http://localhost:8788` | `http://localhost:8788/callback` |

For each, copy the **Client ID** and click **Generate a new client secret** to get the **Client secret**. "Enable Device Flow" stays off.

**B. Cloudflare resources**
* One Worker named `github-connector` (created when you connect the repo in Workers Builds).
* One KV namespace named `github-connector-oauth` (dashboard > Storage & Databases > KV > Create). Copy its **ID** into `wrangler.jsonc` (the ID is not a secret, it is fine in the repo).
* Nothing else. No Durable Objects, no D1, no R2, no paid features.

**C. Secrets and variables**

| Name | Type | Production: where to set | Local: where to set | Value |
|---|---|---|---|---|
| `GITHUB_CLIENT_ID` | Secret | Cloudflare dashboard > Workers > github-connector > Settings > Variables & Secrets (type: Secret) | `.dev.vars` | Client ID of the matching OAuth App |
| `GITHUB_CLIENT_SECRET` | Secret | same | `.dev.vars` | Client secret of the matching OAuth App |
| `MCP_RESOURCE` | Plain variable | `wrangler.jsonc` `vars` (in repo, not secret) | `.dev.vars` overrides it | `https://github-connector.<your-subdomain>.workers.dev/mcp` (local: `http://localhost:8788/mcp`) |
| Allowed username | Hard coded | `src/config.ts` | same | Your GitHub username |

Important: secrets live only in the dashboard and `MCP_RESOURCE` lives only in `wrangler.jsonc`, so a deploy never overwrites one with the other. `keep_vars` is also set so a deploy never wipes dashboard settings. (Update during build: `COOKIE_ENCRYPTION_KEY` from the template is not needed, because the v1 library consent helpers manage their own cookie protection. Only two secrets remain.)

### 5. Step by step: empty repo to working connector

Phase 1B (me, in this folder):
1. Write the code, `wrangler.jsonc`, `package.json`, README, `.dev.vars.example`.
2. Install packages, type check, run locally.

You, local test (about 15 minutes):
3. Create the **local** GitHub OAuth App (table A).
4. Copy `.dev.vars.example` to `.dev.vars` and fill in the local Client ID and secret.
5. Run `npm install`, then `npm run dev`. The server runs at `http://localhost:8788/mcp`.
6. In a second terminal run `npx @modelcontextprotocol/inspector`. In the Inspector: Transport "Streamable HTTP", URL `http://localhost:8788/mcp`, open Auth settings, Quick OAuth Flow, approve, log in to GitHub, then Connect and List Tools. Try `list_repos` and `list_files`. Try `create_repo` with a throwaway name if you want.

You, deploy:
7. On GitHub create the private repo `github-connector`. In this folder: `git init`, `git add .`, `git commit`, `git branch -M main`, `git remote add origin ...`, `git push -u origin main`. (I can run these for you.)
8. Cloudflare dashboard > Storage & Databases > KV > Create namespace `github-connector-oauth`. Copy the ID into `wrangler.jsonc` (`kv_namespaces[0].id`). Commit and push.
9. Find your workers.dev subdomain (dashboard > Workers & Pages, shown on the right, like `yourname.workers.dev`). Put the full URL into `MCP_RESOURCE` in `wrangler.jsonc`. Commit and push.
10. Dashboard > Workers & Pages > Create > Import a repository > pick `github-connector`. Worker name: `github-connector` (must match `name` in `wrangler.jsonc`). Build command: empty. Deploy command: `npx wrangler deploy`. Branch: `main`. Save and deploy. The first deploy may fail on missing secrets; that is fine.
11. Create the **production** GitHub OAuth App (table A) with your real Worker URL.
12. Worker > Settings > Variables & Secrets: add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` as type **Secret**. Then redeploy (Deployments > retry, or push any commit).
13. Open `https://github-connector.<subdomain>.workers.dev/` in a browser. You should see a short "GitHub connector is running" page.

You, connect Claude:
14. Claude (web) > Settings > Connectors > Add custom connector. Name: `GitHub`. URL: `https://github-connector.<subdomain>.workers.dev/mcp`. Leave the advanced OAuth Client ID and secret empty (Claude registers itself automatically). Add.
15. Click Connect. Approve the connector page, log in to GitHub, approve. You are back in Claude, connected.
16. Run the post deploy checklist (written into the README in Phase 1B), ending with a voice test in the Claude phone app.

### 6. Build design (for Phase 1B)

Files:
```
wrangler.jsonc         Worker config Workers Builds reads
package.json           dependencies and scripts (dev, deploy, type-check)
tsconfig.json
.dev.vars.example      template for local secrets (real .dev.vars is git ignored)
src/index.ts           entry: wires OAuthProvider, the /mcp handler, and the login pages
src/config.ts          ALLOWED_USERNAMES and the GitHub scope, in one obvious place
src/auth.ts            /authorize (consent page), /callback (GitHub login + allowlist check)
src/github.ts          small GitHub API helper: requests, friendly error messages
src/tools.ts           the six tools
src/templates.ts       file contents setup_project writes (CLAUDE.md, PHASE files, .gitignore, README)
README.md
```

Tool behavior:
* `list_repos`: your repos, newest updated first, name, private or public, description, URL. Optional filter text.
* `create_repo`: name, description, `private` (default true). Created with an initial README so it is never empty. Name taken gives "A repo named X already exists in your account."
* `list_files`: repo, optional path, optional branch. Shows folders and files.
* `read_file`: repo, path, optional branch. Text files returned as text; binary or very large files return a clear message instead.
* `write_files`: repo, list of `{path, content}`, commit message, optional branch. One commit using the Git Data API (blobs, tree, commit, then move the branch forward with force off). It only creates or updates files and never removes any. Optional `expected_sha` is not needed for v1.
* `setup_project`: name, description, prompt text. Creates the private repo, splits the prompt on `PROMPT: PHASE` headings into `PHASE1.md`, `PHASE2.md`, ..., writes CLAUDE.md, `.gitignore`, README in one commit, returns the repo URL. If the prompt has no such heading, the whole text goes into PHASE1.md.
* Safety: there is no delete tool and no code path that deletes or force pushes. Tools only touch the repo named in the request, under your account.

Error messages (examples): "Not logged in or your GitHub login expired. Reconnect the connector in Claude settings." / "GitHub says this token is missing permission for that action (needs repo scope)." / "GitHub rate limit reached. It resets at 14:05 UTC." / "Repo X not found in your account." / "This connector is private. GitHub user Y is not allowed."

Free plan check: Workers free allows 100,000 requests a day; KV free allows 100,000 reads and 1,000 writes a day (a login uses a handful of writes). GitHub allows 5,000 API calls an hour for a logged in user. Personal use is far below all of these.

---

## Decisions made
1. **Single Worker** using `OAuthProvider` from `@cloudflare/workers-oauth-provider` v1, as in Cloudflare's official GitHub OAuth template. Not the split two Worker design (overkill for one connector).
2. **Stateless MCP** via `createMcpHandler` (no Durable Objects), so it fits the free plan cleanly.
3. **GitHub OAuth App login token** used for API calls, scope `repo` only. No PAT.
4. **Hard coded allowlist** checked at login (no token issued to others) and again on every tool call.
5. **Consent page** kept (one click "Approve" before GitHub), using the library's built in consent helpers. This stops other apps from silently reusing your GitHub login.
6. Two OAuth Apps: one production, one local.
7. Worker name `github-connector`, KV namespace `github-connector-oauth`, binding `OAUTH_KV`, local port 8788.
8. TypeScript, dependencies pinned to the versions in Cloudflare's template (wrangler and workers-types bumped to current). `octokit` replaced by plain `fetch` calls to keep the bundle small and the code easy to read.
9. Allowlist is exactly `helloazmi` (owner instruction 2026-11-15: never allow anyone else; never delete repos, only create).
10. No `COOKIE_ENCRYPTION_KEY`: the v1 consent and upstream helpers (`beginConsent`, `approveConsent`, `beginUpstream`, `finishUpstream`) protect the flow with single use, browser bound cookies. Consent is shown every time (not remembered), which is the safest default.
11. PKCE is used on the GitHub login too (extra protection for the GitHub code).
12. The GitHub API helper only allows GET, POST and PATCH (no DELETE or PUT method exists in code). Branch updates always send `force: false`. Tools take a repo name only and always use the logged in account as owner, so they cannot touch other people's repos.
13. Tool annotations mark read tools as read only and every tool as non destructive, which helps Claude choose correctly.
14. `setup_project` splits phases on lines that begin with `PROMPT: PHASE <number>` (markdown `#`, `*` allowed in front). Intro text before the first heading goes into PHASE1. No headings means one PHASE1.md.
15. `.gitignore` for new projects always blocks secrets, video, audio, model files and OS clutter, and adds Node or Python sections when the prompt mentions them.

## Progress log
* 2026-11-15: Created `_INSTRUCTIONS/PHASE1.md`, root `CLAUDE.md`, `.gitignore`.
* 2026-11-15: Researched Cloudflare docs and the official GitHub OAuth template (workers-oauth-provider 1.2.x, agents 0.29.x, @modelcontextprotocol/server 2.3.1). Wrote this plan.
* 2026-11-15: Owner approved and gave username `helloazmi`. Started Phase 1B.
* 2026-11-15: Created package.json, installed dependencies (workers-oauth-provider 1.2.4, agents 0.29.0, @modelcontextprotocol/server 2.3.1, hono 4.13, zod 4.6, wrangler 4.162). Checked the library's real API in node_modules.
* 2026-11-15: Wrote src/config.ts, src/github.ts, src/templates.ts, src/tools.ts, src/auth.ts, src/index.ts, wrangler.jsonc, tsconfig.json, .dev.vars.example. Generated worker-configuration.d.ts. Type check passes.
* 2026-11-15: Local tests with `wrangler dev` and placeholder secrets: home page 200; /mcp without token returns 401 with the discovery header; OAuth metadata and protected resource metadata correct; automatic client registration works; approval page renders with anti framing headers; Approve redirects to GitHub with scope `repo` and PKCE; replaying the approval and a forged /callback are both refused.
* 2026-11-15: Temporary test harness (deleted afterwards): all six tools listed; a bad token gives the friendly "not logged in" message; bad file paths (`../`) and bad repo names are rejected. Phase splitting tested with 3 phases, no phases, and markdown headings.
* 2026-11-15: Wrote README (setup steps, secrets table, rotation, Claude connector, test checklist with voice test).
* 2026-11-16: Owner created the local GitHub OAuth App. GitHub's new form has a "Redirect URIs" list and an "Expire user access tokens" box (ticked by default); owner unticked it, because the connector does not refresh GitHub tokens. README updated.
* 2026-11-16: Added a log line in src/github.ts that records the GitHub path, status and token scopes on any GitHub error (never the token).
* 2026-11-16: REAL local test with MCP Inspector passed: GitHub login and allowlist OK, list_repos OK, setup_project created private repo helloazmi/setup-test with CLAUDE.md, PHASE1.md, PHASE2.md, .gitignore, README.md in one commit. Part A done.
* 2026-11-16: Pushed to private repo helloazmi/claude-custom-connector-github (owner chose this name; Worker name stays github-connector). Created KV namespace github-connector-oauth (id f2aafd8232144f60a9e343e709ca0d28). Set MCP_RESOURCE to https://github-connector.azmi-akash.workers.dev/mcp.
* 2026-11-16: Worker github-connector created in Cloudflare (the import flow first said it did not exist, but it had created a placeholder Worker). Owner created the production GitHub OAuth App (callback https://github-connector.azmi-akash.workers.dev/callback), added GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET as Secrets in the dashboard, and connected the repo under Settings > Builds (branch main, deploy command npx wrangler deploy, preview builds off). Pushed this log update to trigger the first build.
* 2026-11-16: First Workers Build succeeded: https://github-connector.azmi-akash.workers.dev is live (home page OK, /mcp returns 401 with correct discovery metadata). Owner added the custom connector in Claude and connected it.
* 2026-11-16: Added HOW-IT-WORKS.md (plain language overview of Claude, connector, GitHub and Cloudflare), linked from README.

## Open issues
1. Local test against real GitHub passed (2026-11-16). Production not yet deployed.
5. GitHub OAuth Apps must have "Expire user access tokens" unticked; otherwise the connector needs reconnecting every 8 hours. Token refresh support could be added later if wanted.
6. wrangler dev warns that CIMD (Client ID Metadata Documents) is off. Claude uses automatic registration (DCR), which is on, so this is fine. Can be enabled later with the `global_fetch_strictly_public` flag if needed.
2. `wrangler.jsonc` placeholders filled in (KV ID and subdomain azmi-akash).
3. `list_repos` reads up to 500 repos (5 pages). Fine for personal use.
4. `read_file` handles text files up to about 1 MB (GitHub API limit) and shows at most 200,000 characters.

## Next steps
1. Done: README section A (local test).
2. Done: README section B (deploy).
3. Done: README section C (connector added in Claude). Remaining: the test checklist, ending with the voice test.
4. Report any failures here under Open issues; then mark Phase 1 done.
