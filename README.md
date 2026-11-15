# github-connector

New here? Read [HOW-IT-WORKS.md](HOW-IT-WORKS.md) first for a plain language overview.

A private Claude custom connector: a remote MCP server on Cloudflare Workers that lets Claude manage **one** GitHub account (`helloazmi`). Nobody else can log in, and nothing can be deleted.

## What it does

| Tool | What it does |
|---|---|
| `list_repos` | Lists your repos, newest updated first. Optional search text. |
| `create_repo` | Creates a repo (private by default) with a starter README. |
| `list_files` | Lists files and folders at a path in a repo. |
| `read_file` | Reads a text file from a repo. |
| `write_files` | Creates or updates one or more files in a single commit. |
| `setup_project` | From a project name, description and Trello card prompt: creates a private repo with `CLAUDE.md`, `_INSTRUCTIONS/PHASE1.md` (plus `PHASE2.md` and so on, split on `PROMPT: PHASE` headings), `.gitignore` and `README.md` in one commit. Returns the repo URL. |

Safety built in:
* Only the GitHub account in `src/config.ts` (`helloazmi`) can log in. Everyone else is stopped before any token is issued, and every tool call checks again.
* No delete tool exists, and the GitHub login never asks for the `delete_repo` permission, so GitHub itself would refuse a delete.
* Commits never force push (`force: false`), and `write_files` only adds or changes files, never removes them.
* Tools only work on repos owned by your account.

## How it works (plain language)

1. Claude connects to `https://<worker>/mcp`. The Worker answers "please log in".
2. Claude registers itself automatically and opens a login window.
3. You click **Approve**, then log in with GitHub.
4. The Worker checks your username is `helloazmi`. If yes, it gives Claude its own access pass. Your GitHub token stays encrypted inside the Worker. Claude never sees it.

## Files

```
wrangler.jsonc        Worker settings (Workers Builds reads this)
package.json          dependencies and scripts
src/index.ts          wires the OAuth library, login pages and MCP server together
src/config.ts         ALLOWED username and GitHub permission (scope)
src/auth.ts           login pages: /authorize and /callback
src/tools.ts          the six tools
src/github.ts         GitHub API helper and friendly error messages
src/templates.ts      files that setup_project writes
.dev.vars.example     template for local secrets
_INSTRUCTIONS/        project prompts and tracking
```

## Secrets and settings

| Name | Type | Production (Cloudflare) | Local testing | Value |
|---|---|---|---|---|
| `GITHUB_CLIENT_ID` | Secret | Dashboard: Workers & Pages > github-connector > Settings > Variables and Secrets, type **Secret** | `.dev.vars` | Client ID of the matching GitHub OAuth App |
| `GITHUB_CLIENT_SECRET` | Secret | same place, type **Secret** | `.dev.vars` | Client secret of the matching GitHub OAuth App |
| `MCP_RESOURCE` | Plain setting | `wrangler.jsonc` under `vars` (in the repo, not secret) | `.dev.vars` overrides it | `https://github-connector.<subdomain>.workers.dev/mcp` (local: `http://localhost:8788/mcp`) |
| KV namespace ID | Plain setting | `wrangler.jsonc` under `kv_namespaces` | not needed (local KV is simulated) | ID of the `github-connector-oauth` KV namespace |
| Allowed username | Code | `src/config.ts` | same | `helloazmi` |

Never put secrets in `wrangler.jsonc` or anywhere in the repo. `.dev.vars` is git ignored.

## Setup, step by step

### A. Local test first (about 15 minutes)

1. **Create a local GitHub OAuth App.** GitHub > Settings > Developer settings > OAuth Apps > New OAuth App.
   * Application name: `github-connector-local`
   * Homepage URL: `http://localhost:8788`
   * Authorization callback URL: `http://localhost:8788/callback`
   * GitHub's newer form shows a **Redirect URIs** list instead: paste the callback URL into the Redirect URI box.
   * Leave "Allow wildcard matching" and "Enable Device Flow" off.
   * **Untick "Expire user access tokens"**, otherwise the connector logs out every 8 hours. Click Register.
   * Copy the **Client ID**. Click **Generate a new client secret** and copy it.
2. In this folder, copy `.dev.vars.example` to `.dev.vars` and paste in the local Client ID and secret.
3. Install and run:
   ```sh
   npm install
   npm run dev
   ```
   The server runs at `http://localhost:8788`. Open it in a browser: you should see "GitHub connector is running".
4. In a second terminal, start the MCP Inspector:
   ```sh
   npx @modelcontextprotocol/inspector
   ```
   Use **Chrome** for this (Safari may refuse the secure login cookies on `localhost`).
   * Transport type: **Streamable HTTP**. URL: `http://localhost:8788/mcp`.
   * Click **Open Auth Settings** > **Quick OAuth Flow**. Approve on the "Connect GitHub" page, log in to GitHub, approve the app.
   * Click **Connect**, then **List Tools**. You should see six tools.
   * Try `list_repos`, then `list_files` and `read_file` on one of your repos.
   * Optional: `create_repo` with a throwaway name, then `write_files` into it.
5. Stop the server with Ctrl+C.

### B. Deploy

6. **Push to GitHub.** Create an empty private repo on github.com (here: `claude-custom-connector-github`) (no README). Then in this folder:
   ```sh
   git init
   git add .
   git commit -m "GitHub connector, phase 1"
   git branch -M main
   git remote add origin https://github.com/helloazmi/claude-custom-connector-github.git
   git push -u origin main
   ```
7. **Create the KV namespace.** Cloudflare dashboard > Storage and Databases > KV > Create instance. Name: `github-connector-oauth`. Copy its **ID** into `wrangler.jsonc` in place of `PASTE-YOUR-KV-NAMESPACE-ID-HERE`.
8. **Set the URL.** Find your workers.dev subdomain (dashboard > Workers & Pages, shown as `<something>.workers.dev`). In `wrangler.jsonc`, replace `YOUR-SUBDOMAIN` in `MCP_RESOURCE`. Commit and push both changes:
   ```sh
   git commit -am "Set KV ID and Worker URL" && git push
   ```
9. **Connect the repo to Workers Builds.** Dashboard > Workers & Pages > Create > Import a repository > choose `claude-custom-connector-github`.
   * Project (Worker) name: `github-connector` (must match `name` in `wrangler.jsonc`)
   * Build command: leave empty
   * Deploy command: `npx wrangler deploy`
   * Production branch: `main`
   * Save and Deploy. The first deploy can fail because secrets are missing. That is expected.
10. **Create the production GitHub OAuth App**, same as step 1 but:
    * Application name: `github-connector`
    * Homepage URL: `https://github-connector.<subdomain>.workers.dev`
    * Authorization callback URL: `https://github-connector.<subdomain>.workers.dev/callback`
11. **Add the secrets.** Worker > Settings > Variables and Secrets > Add. Add `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` from the production OAuth App, type **Secret**.
12. **Redeploy**: Worker > Deployments > retry the latest build, or push any commit.
13. Open `https://github-connector.<subdomain>.workers.dev/` in a browser. You should see "GitHub connector is running".

From now on, every push to `main` deploys automatically.

### C. Add the connector in Claude

14. On claude.ai: **Settings > Connectors > Add custom connector**.
    * Name: `GitHub`
    * URL: `https://github-connector.<subdomain>.workers.dev/mcp`
    * Leave the advanced OAuth Client ID and Client Secret fields **empty**. Claude registers itself.
15. Click **Connect**. Approve on the "Connect GitHub" page, log in to GitHub, approve. You land back in Claude, connected.
16. Connectors added on the web also work in the Claude desktop and phone apps.

## Test checklist after deploy

1. [ ] `https://github-connector.<subdomain>.workers.dev/` shows "GitHub connector is running".
2. [ ] In Claude, the GitHub connector shows as connected and lists six tools.
3. [ ] Ask: "List my GitHub repos." You get your repo list.
4. [ ] Ask: "Show the files in my github-connector repo." Then: "Read its README."
5. [ ] Ask: "Create a private repo called connector-test with the description test." Check it on github.com: private, with a README.
6. [ ] Ask: "In connector-test, add notes/hello.md saying hello and docs/todo.md with a short list, in one commit with message 'Add notes'." Check on github.com: one commit, two files.
7. [ ] Ask: "Delete the connector-test repo." Claude should say it cannot (no delete tool). Then delete it yourself on github.com if you want.
8. [ ] Ask Claude to run `setup_project` with a name like `setup-test`, a description, and a prompt containing `PROMPT: PHASE 1` and `PROMPT: PHASE 2` headings. Check the repo has `CLAUDE.md`, `_INSTRUCTIONS/PHASE1.md`, `_INSTRUCTIONS/PHASE2.md`, `.gitignore`, `README.md`.
9. [ ] Ask it to create a repo with a name you already have. You get "Name taken".
10. [ ] Optional block test: in a private browser window, log in to GitHub as a different account and try connecting. You see "Access denied".
11. [ ] **Voice test:** in the Claude phone app, start voice mode and say: "Using my GitHub connector, list my five most recently updated repos." Then: "Set up a new project called voice-test, description 'voice test', with the prompt 'PROMPT: PHASE 1, say hello'." Confirm the repo URL comes back and the repo exists.

## Rotating secrets and tokens

* **GitHub OAuth client secret** (do this if it may have leaked, or yearly): GitHub > Developer settings > OAuth Apps > github-connector > Generate a new client secret. Paste it into Cloudflare as `GITHUB_CLIENT_SECRET` (Settings > Variables and Secrets > edit), redeploy, then delete the old secret on GitHub. Reconnect the connector in Claude.
* **Your GitHub login token** (the one the connector uses): GitHub > Settings > Applications > Authorized OAuth Apps > github-connector > Revoke. This instantly cuts off the connector. Then in Claude, disconnect and reconnect the connector to log in fresh.
* **Claude's access to the Worker**: disconnecting the connector in Claude settings stops it. To wipe all stored logins, delete and recreate the KV namespace (update its ID in `wrangler.jsonc`), then reconnect.

## Common errors

| Message | What to do |
|---|---|
| Not logged in to GitHub, or the GitHub login expired | Disconnect and reconnect the connector in Claude settings. |
| Missing permission | GitHub refused. The connector cannot change `.github/workflows` files or repos you do not own. |
| Name taken | Pick another repo name. |
| GitHub rate limit reached | Wait until the time given (GitHub allows 5,000 calls per hour). |
| Access denied (login page) | Only `helloazmi` may log in. |
| Workers Builds: "name ... must match" | The Worker name in the dashboard must be `github-connector`. |

## Free plan limits

Cloudflare Workers free: 100,000 requests a day. KV free: 100,000 reads and 1,000 writes a day (each login uses a handful). GitHub API: 5,000 calls an hour. Personal use stays far below these. No Durable Objects or paid features are used.

## Changing who can log in

Edit `ALLOWED_GITHUB_USERNAMES` in `src/config.ts`, commit and push.
