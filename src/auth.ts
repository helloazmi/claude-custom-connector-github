/**
 * The login pages. This is the "doorman" part of the connector.
 *
 * The flow when you add the connector in Claude:
 *   1. GET  /authorize  Claude sends you here. We show a one click "Approve" page.
 *   2. POST /authorize  You clicked Approve. We send you to GitHub to log in.
 *   3. GET  /callback   GitHub sends you back. We check your username against
 *                       the allowlist. Only then do we give Claude its access token.
 *
 * The OAuth library (OAUTH_PROVIDER) does the security heavy lifting: it checks
 * which app is asking, ties every step to your browser with cookies, makes each
 * link work only once for ten minutes, and stores everything encrypted.
 */

import {
	AuthorizationError,
	authorizationErrorRedirect,
	CimdFetchError,
	type ConsentDescription,
	type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import { ALLOWED_GITHUB_USERNAMES, GITHUB_SCOPE, isAllowedUser, type Props } from "./config";

type Bindings = Env & { OAUTH_PROVIDER: OAuthHelpers };
const app = new Hono<{ Bindings: Bindings }>();

/** Make any text safe to put in an HTML page. */
const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** A simple, readable HTML page. */
function page(title: string, body: string, status = 200, headers = new Headers()): Response {
	headers.set("Content-Type", "text/html; charset=utf-8");
	return new Response(
		`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.5; color: #1f2328; background: #fff; }
  .box { border: 1px solid #d0d7de; border-radius: 12px; padding: 1.5rem; }
  button { font: inherit; padding: .6rem 1.2rem; border-radius: 8px; border: 1px solid #1f883d; background: #1f883d; color: #fff; cursor: pointer; }
  button.secondary { background: #f6f8fa; color: #1f2328; border-color: #d0d7de; }
  .warn { background: #fff8c5; border-radius: 8px; padding: .6rem .8rem; }
  @media (prefers-color-scheme: dark) { body { background: #0d1117; color: #e6edf3; } .box { border-color: #30363d; } .warn { background: #3b2e00; } button.secondary { background: #21262d; color: #e6edf3; border-color: #30363d; } }
</style></head>
<body><div class="box"><h1>${escape(title)}</h1>${body}</div></body></html>`,
		{ status, headers },
	);
}

/** Show an error page (used whenever a redirect back to the app is not safe). */
const errorPage = (message: string, status = 400) =>
	page("Could not connect", `<p>${escape(message)}</p><p>Close this window and try connecting again from Claude.</p>`, status);

/** The approval page shown before going to GitHub. */
function consentPage(details: ConsentDescription, handle: string, headers: Headers): Response {
	const origin = details.clientDomain
		? `Published by <strong>${escape(details.clientDomain)}</strong>.`
		: "This app registered itself, so its name is not verified.";
	const loopback = details.redirectIsLoopback
		? `<p class="warn"><strong>Access will be sent to an app on this computer.</strong> Continue only if you just started connecting from it (for example the MCP Inspector).</p>`
		: "";
	return page(
		"Connect GitHub",
		`<p><strong>${escape(details.clientName || "An app")}</strong> wants to use your private GitHub connector.</p>
<p>${origin} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${loopback}
<p>Next you will log in with GitHub. Only the account <strong>${escape(ALLOWED_GITHUB_USERNAMES.join(", "))}</strong> is allowed.</p>
<form method="post">
  <input type="hidden" name="handle" value="${escape(handle)}">
  <p><button name="decision" value="approve">Approve and log in with GitHub</button>
     <button class="secondary" name="decision" value="deny">Cancel</button></p>
</form>`,
		200,
		headers,
	);
}

/** Turn library errors into the right response, as the library docs recommend. */
function handleAuthError(error: unknown): Response {
	if (error instanceof AuthorizationError && error.redirectTo) {
		return Response.redirect(error.redirectTo, 302);
	}
	if (error instanceof AuthorizationError) return errorPage(error.description);
	if (error instanceof CimdFetchError) return errorPage("This app could not be verified.");
	throw error; // a real bug or outage: let Cloudflare show it as a 500 and log it
}

/** PKCE: a one time secret so a stolen GitHub code is useless to anyone else. */
async function sha256Base64Url(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return btoa(String.fromCharCode(...new Uint8Array(digest)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

// Step 1: show the approval page --------------------------------------------
app.get("/authorize", async (c) => {
	try {
		const oauth = c.env.OAUTH_PROVIDER;
		const request = await oauth.parseAuthRequest(c.req.raw);
		const details = await oauth.describeConsent(request);
		const consent = await oauth.beginConsent(request);
		return consentPage(details, consent.handle, consent.headers);
	} catch (error) {
		return handleAuthError(error);
	}
});

// Step 2: approved, so send the browser to GitHub ---------------------------
app.post("/authorize", async (c) => {
	try {
		const oauth = c.env.OAUTH_PROVIDER;
		const form = await c.req.raw.formData();
		const handle = String(form.get("handle") ?? "");

		if (form.get("decision") !== "approve") {
			const denied = await oauth.denyConsent(c.req.raw, handle);
			return new Response(null, { status: 302, headers: denied.headers });
		}

		const approved = await oauth.approveConsent(c.req.raw, handle);
		const verifier = crypto.randomUUID() + crypto.randomUUID();
		const { state, headers } = await oauth.beginUpstream(approved.request, {
			data: { verifier },
			headers: approved.headers,
		});

		const github = new URL("https://github.com/login/oauth/authorize");
		github.searchParams.set("client_id", c.env.GITHUB_CLIENT_ID);
		github.searchParams.set("redirect_uri", new URL("/callback", c.req.url).href);
		github.searchParams.set("scope", GITHUB_SCOPE);
		github.searchParams.set("state", state);
		github.searchParams.set("code_challenge", await sha256Base64Url(verifier));
		github.searchParams.set("code_challenge_method", "S256");
		github.searchParams.set("allow_signup", "false");
		headers.set("Location", github.href);
		return new Response(null, { status: 302, headers });
	} catch (error) {
		return handleAuthError(error);
	}
});

// Step 3: back from GitHub. Check who it is, then finish ---------------------
app.get("/callback", async (c) => {
	try {
		const oauth = c.env.OAUTH_PROVIDER;
		const { request: original, data, headers } = await oauth.finishUpstream<{ verifier: string }>(c.req.raw);
		const url = new URL(c.req.url);

		// You pressed Cancel on GitHub, or GitHub had a problem.
		if (url.searchParams.get("error")) {
			headers.set("Location", authorizationErrorRedirect(original, "access_denied"));
			return new Response(null, { status: 302, headers });
		}

		// Swap GitHub's one time code for a GitHub access token.
		const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
			method: "POST",
			headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				client_id: c.env.GITHUB_CLIENT_ID,
				client_secret: c.env.GITHUB_CLIENT_SECRET,
				code: url.searchParams.get("code") ?? "",
				redirect_uri: new URL("/callback", c.req.url).href,
				code_verifier: data.verifier,
			}),
		});
		const tokenData = (await tokenResponse.json().catch(() => ({}))) as {
			access_token?: string;
			error_description?: string;
		};
		if (!tokenData.access_token) {
			console.error("GitHub token exchange failed", tokenData.error_description);
			return errorPage(`GitHub login failed: ${tokenData.error_description ?? "no access token returned"}.`, 502);
		}

		// Ask GitHub who just logged in.
		const userResponse = await fetch("https://api.github.com/user", {
			headers: {
				Authorization: `Bearer ${tokenData.access_token}`,
				Accept: "application/vnd.github+json",
				"User-Agent": "github-connector-mcp",
			},
		});
		if (!userResponse.ok) return errorPage("Could not read your GitHub profile. Please try again.", 502);
		const user = (await userResponse.json()) as { login: string; name: string | null };

		// THE ALLOWLIST CHECK. Anyone not on the list stops here, and no token is issued.
		if (!isAllowedUser(user.login)) {
			console.warn("Blocked login attempt from GitHub user", user.login);
			return page(
				"Access denied",
				`<p>This connector is private. The GitHub account <strong>${escape(user.login)}</strong> is not allowed to use it.</p>`,
				403,
			);
		}

		// Allowed: give Claude its own access token. The GitHub token travels
		// inside it, encrypted, and is only readable by this Worker.
		const props: Props = { login: user.login, name: user.name ?? user.login, accessToken: tokenData.access_token };
		const { redirectTo } = await oauth.completeAuthorization({
			request: original,
			userId: user.login,
			metadata: { label: user.login },
			scope: original.scope,
			props,
		});
		headers.set("Location", redirectTo);
		return new Response(null, { status: 302, headers });
	} catch (error) {
		return handleAuthError(error);
	}
});

// A friendly home page, handy to check the Worker is up ----------------------
app.get("/", () =>
	page(
		"GitHub connector is running",
		"<p>This is a private Claude connector. Add <code>/mcp</code> to this address in Claude settings to use it.</p>",
	),
);

export { app as AuthHandler };
