# How the GitHub connector works (plain language)

In short: **the connector is a translator and messenger between Claude and GitHub.** Claude asks, the connector checks it is really you, then does the work on GitHub.

## The three players

| Player | What it is | Its job |
|---|---|---|
| **Claude** | The AI you talk to (web, desktop, phone) | Understands what you want and picks the right tool |
| **The connector** | A small program on a Cloudflare server | Translator and messenger between Claude and GitHub |
| **GitHub** | Where your projects (repos) live | Stores your code and files |

## GitHub plays two roles

1. **Home of the connector's code.** The repo `claude-custom-connector-github` holds the instructions for the connector, like a recipe book.
2. **The place the connector works on.** Your other repos (for example `home-app` or `setup-test`) are what the connector reads and changes for you.

The recipe book lives on GitHub, but the **cooking happens on Cloudflare**.

## How the connector got onto Cloudflare

```
Your Mac  --push-->  GitHub repo  --Cloudflare copies it-->  Cloudflare server (live 24/7)
(where the code      (the recipe     (automatically, on        github-connector.
 is written)          book)           every change)             azmi-akash.workers.dev
```

Whenever the code changes on GitHub (the `main` branch), Cloudflare picks up the new version by itself within about a minute. Your Mac does not need to be on.

## What happens when you ask Claude something

Example: *"Create a private repo called photo-app."*

```
1. You        --> Claude      "Create a private repo called photo-app"
2. Claude     --> Connector   "Run create_repo with name = photo-app"
3. Connector checks           "Is this really helloazmi?"  Yes
4. Connector  --> GitHub      "Create a private repo named photo-app"
5. GitHub     --> Connector   "Done, here is the link"
6. Connector  --> Claude      "Created: github.com/helloazmi/photo-app"
7. Claude     --> You         "Done! Here is your new repo: ..."
```

Claude never talks to GitHub directly. It only talks to the connector, and the connector does the GitHub work.

## The keys: who holds what

Think of the connector as a **doorman with a key**:

* When you connected it (the "Approve" and "Log in with GitHub" step), GitHub gave the doorman a **key to your repos**.
* The doorman **keeps that key locked inside Cloudflare** and never hands it to Claude.
* Claude only gets a **visitor badge** that says "helloazmi sent me".
* Every time Claude knocks, the doorman checks the badge. If it is not helloazmi, **the door stays shut**.

## What the connector can and cannot do

| Can do | Can never do |
|---|---|
| List your repos | Delete repos |
| Create new repos (private by default) | Delete files |
| List and read files | Overwrite history (force push) |
| Create or update files in one commit | Touch other people's repos |
| Set up a new project from a Trello prompt | Let anyone except helloazmi in |

## Where everything lives

| Thing | Where |
|---|---|
| The connector's code (recipe book) | GitHub: `claude-custom-connector-github` |
| The running connector | Cloudflare: `https://github-connector.azmi-akash.workers.dev` |
| The secrets (GitHub app ID and password) | Cloudflare: Worker settings, hidden |
| Login memory | Cloudflare KV storage: `github-connector-oauth` |
| A working copy for future changes | Your Mac, the project folder |

## In one sentence

You talk to Claude, Claude asks the connector, the connector checks it is you and then does the work on GitHub with the key it keeps safe on Cloudflare.
