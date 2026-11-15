/**
 * A tiny helper for talking to the GitHub REST API.
 *
 * Every request goes through `github()`. When GitHub says no, we turn its
 * answer into a plain English message that Claude can read out to you.
 *
 * Safety: this file only knows how to read, create and update. There is no
 * delete helper, and the one place that moves a branch forward always sends
 * force: false, so history can never be overwritten.
 */

const API = "https://api.github.com";

/** An error whose message is safe and useful to show to the user. */
export class FriendlyError extends Error {}

type Method = "GET" | "POST" | "PATCH";

/**
 * Call the GitHub API and return the parsed JSON.
 * `method` is limited to GET, POST and PATCH on purpose: no DELETE, no PUT.
 */
export async function github<T = any>(
	token: string,
	method: Method,
	path: string,
	body?: unknown,
): Promise<T> {
	const response = await fetch(`${API}${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			"User-Agent": "github-connector-mcp",
			...(body ? { "Content-Type": "application/json" } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});

	if (response.ok) {
		return (await response.json()) as T;
	}

	throw await toFriendlyError(response);
}

/** Turn a failed GitHub response into a message a person understands. */
async function toFriendlyError(response: Response): Promise<FriendlyError> {
	let githubMessage = "";
	try {
		const data = (await response.json()) as { message?: string; errors?: { message?: string }[] };
		githubMessage = [data.message, ...(data.errors ?? []).map((e) => e.message)]
			.filter(Boolean)
			.join(". ");
	} catch {
		// Body was not JSON. That is fine, we still know the status code.
	}

	const status = response.status;
	const remaining = response.headers.get("x-ratelimit-remaining");

	// Log what failed (never the token) so problems show up in the Worker logs.
	console.warn(
		`GitHub API ${status} on ${new URL(response.url).pathname}: ${githubMessage || "(no message)"}; ` +
			`token scopes: ${response.headers.get("x-oauth-scopes") ?? "(none reported)"}`,
	);

	// Rate limit: GitHub uses 429, or 403 with zero requests remaining.
	if (status === 429 || (status === 403 && remaining === "0")) {
		const reset = Number(response.headers.get("x-ratelimit-reset"));
		const when = reset ? new Date(reset * 1000).toUTCString() : "in a few minutes";
		return new FriendlyError(`GitHub rate limit reached. Try again after ${when}.`);
	}

	if (status === 401) {
		return new FriendlyError(
			"Not logged in to GitHub, or the GitHub login expired or was revoked. " +
				"Disconnect and reconnect the GitHub connector in Claude settings.",
		);
	}

	if (status === 403) {
		return new FriendlyError(
			`Missing permission: GitHub refused this action (${githubMessage || "forbidden"}). ` +
				"The connector can only create and update repos and files you own, " +
				"and cannot change files in .github/workflows.",
		);
	}

	if (status === 404) {
		return new FriendlyError(
			"Not found: that repo, branch or path does not exist in your account (or the connector cannot see it).",
		);
	}

	if (status === 409) {
		return new FriendlyError(
			`Conflict: ${githubMessage || "the repo changed or is empty"}. ` +
				"If the repo is completely empty, add a first file on github.com, then try again.",
		);
	}

	if (status === 422) {
		if (/name already exists/i.test(githubMessage)) {
			return new FriendlyError("Name taken: a repo with that name already exists in your account.");
		}
		return new FriendlyError(`GitHub rejected the request: ${githubMessage || "invalid input"}.`);
	}

	return new FriendlyError(`GitHub error ${status}: ${githubMessage || response.statusText}.`);
}

/** Build a "/a/b/c" style URL path from a repo file path, encoding each part safely. */
export function encodePath(path: string): string {
	return path
		.split("/")
		.filter((part) => part.length > 0)
		.map(encodeURIComponent)
		.join("/");
}

export type FileToWrite = { path: string; content: string };

/**
 * Create or update several files in ONE commit, using the Git Data API:
 *   1. find the latest commit on the branch
 *   2. build a new file tree on top of it (only adds or changes files, never removes)
 *   3. create a commit with that tree
 *   4. move the branch to the new commit, with force: false
 * Returns the new commit's web URL.
 */
export async function commitFiles(options: {
	token: string;
	owner: string;
	repo: string;
	branch?: string;
	message: string;
	files: FileToWrite[];
}): Promise<{ commitUrl: string; branch: string }> {
	const { token, owner, repo, message, files } = options;
	const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

	// Use the repo's default branch (usually "main") unless one was given.
	const branch = options.branch || (await github(token, "GET", base)).default_branch;

	// 1. Latest commit on the branch, and the file tree it points to.
	const ref = await github(token, "GET", `${base}/git/ref/heads/${encodePath(branch)}`);
	const parentSha: string = ref.object.sha;
	const parent = await github(token, "GET", `${base}/git/commits/${parentSha}`);

	// 2. New tree = old tree + our files. Using base_tree means every other file stays as is.
	const tree = await github(token, "POST", `${base}/git/trees`, {
		base_tree: parent.tree.sha,
		tree: files.map((file) => ({
			path: file.path,
			mode: "100644", // a normal (non executable) file
			type: "blob",
			content: file.content,
		})),
	});

	// 3. The commit itself.
	const commit = await github(token, "POST", `${base}/git/commits`, {
		message,
		tree: tree.sha,
		parents: [parentSha],
	});

	// 4. Move the branch forward. force: false means GitHub refuses if this
	// would rewrite history (for example if someone pushed in the meantime).
	await github(token, "PATCH", `${base}/git/refs/heads/${encodePath(branch)}`, {
		sha: commit.sha,
		force: false,
	});

	return { commitUrl: commit.html_url, branch };
}

/**
 * Check a file path before writing it. Rejects anything odd, like "../",
 * absolute paths or empty names, so a typo cannot land somewhere unexpected.
 */
export function checkFilePath(path: string): string | null {
	if (!path || path.trim() !== path) return `Invalid path "${path}": it is empty or has spaces at the ends.`;
	if (path.startsWith("/")) return `Invalid path "${path}": use a path relative to the repo root, without a leading slash.`;
	if (path.endsWith("/")) return `Invalid path "${path}": that is a folder, give a file name.`;
	const parts = path.split("/");
	if (parts.some((p) => p === "" || p === "." || p === ".." || p === ".git")) {
		return `Invalid path "${path}": it contains an empty, ".", ".." or ".git" part.`;
	}
	return null;
}

/** Repo names on GitHub: letters, numbers, ".", "_" and "-" only. */
export function checkRepoName(name: string): string | null {
	if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || name === "." || name === "..") {
		return `Invalid repo name "${name}": use only letters, numbers, ".", "_" and "-" (no spaces).`;
	}
	return null;
}
