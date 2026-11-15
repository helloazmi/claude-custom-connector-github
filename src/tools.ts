/**
 * The six tools Claude can use.
 *
 * Each tool has a clear name, a description written for Claude (so it picks
 * the right one), and a list of inputs. All tools work only on repos owned by
 * the logged in account. None of them can delete anything.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Props } from "./config";
import { checkFilePath, checkRepoName, commitFiles, encodePath, FriendlyError, github } from "./github";
import { projectFiles } from "./templates";

/** The shape every tool returns: a list of text blocks for Claude to read. */
type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ content: [{ type: "text", text }], isError: true });

/**
 * Wrap a tool so any error becomes a clear message for Claude instead of a crash.
 * FriendlyError messages are passed through as is; anything unexpected is
 * reported in general terms.
 */
function safely<A>(run: (args: A) => Promise<ToolResult>) {
	return async (args: A): Promise<ToolResult> => {
		try {
			return await run(args);
		} catch (error) {
			if (error instanceof FriendlyError) return fail(error.message);
			console.error("Unexpected tool error", error);
			return fail(`Something went wrong in the connector: ${(error as Error)?.message ?? "unknown error"}.`);
		}
	};
}

// Hints that help Claude understand which tools only read and which change things.
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const WRITES = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

// Reusable input descriptions.
const repoInput = z
	.string()
	.describe('Repo name in your account, without the owner, for example "my-project".');
const branchInput = z
	.string()
	.optional()
	.describe("Branch name. Leave empty to use the repo's default branch (usually main).");

/** Biggest file read_file will return as text, to keep answers manageable. */
const MAX_READ_CHARS = 200_000;

export function registerTools(server: McpServer, props: Props) {
	const token = props.accessToken;
	const owner = props.login;
	const repoPath = (repo: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

	// 1. list_repos ---------------------------------------------------------
	server.registerTool(
		"list_repos",
		{
			title: "List my GitHub repos",
			description:
				"List the GitHub repositories owned by the user, most recently updated first. " +
				"Shows name, private or public, description and URL. Use this to find a repo name before reading or writing files.",
			inputSchema: z.object({
				search: z.string().optional().describe("Optional text to filter repo names and descriptions."),
				limit: z.number().int().min(1).max(100).default(30).describe("How many repos to return (1 to 100)."),
			}),
			annotations: READ_ONLY,
		},
		safely(async ({ search, limit }: { search?: string; limit: number }) => {
			// GitHub returns at most 100 repos per page, so read up to 5 pages (500 repos).
			const repos: any[] = [];
			for (let page = 1; page <= 5; page++) {
				const batch: any[] = await github(
					token,
					"GET",
					`/user/repos?affiliation=owner&sort=updated&per_page=100&page=${page}`,
				);
				repos.push(...batch);
				if (batch.length < 100) break;
			}
			const needle = search?.toLowerCase();
			const matching = repos
				.filter((r) => !needle || `${r.name} ${r.description ?? ""}`.toLowerCase().includes(needle))
				.slice(0, limit);
			if (matching.length === 0) return ok(search ? `No repos match "${search}".` : "You have no repos yet.");
			const lines = matching.map(
				(r) =>
					`* ${r.name} (${r.private ? "private" : "public"})${r.description ? `: ${r.description}` : ""}\n  ${r.html_url}`,
			);
			return ok(`${matching.length} repo(s):\n${lines.join("\n")}`);
		}),
	);

	// 2. create_repo --------------------------------------------------------
	server.registerTool(
		"create_repo",
		{
			title: "Create a GitHub repo",
			description:
				"Create a new, empty GitHub repository in the user's account with a starter README. " +
				"Private by default. For a new project from a Trello card prompt, use setup_project instead.",
			inputSchema: z.object({
				name: z.string().describe('Repo name: letters, numbers, ".", "_" and "-" only, for example "my-project".'),
				description: z.string().optional().describe("Short one line description."),
				private: z.boolean().default(true).describe("Keep the repo private (default true)."),
			}),
			annotations: WRITES,
		},
		safely(async (args: { name: string; description?: string; private: boolean }) => {
			const problem = checkRepoName(args.name);
			if (problem) return fail(problem);
			const repo = await github(token, "POST", "/user/repos", {
				name: args.name,
				description: args.description ?? "",
				private: args.private,
				auto_init: true, // adds a README, so the repo is never completely empty
			});
			return ok(`Created ${repo.private ? "private" : "public"} repo ${repo.full_name}: ${repo.html_url}`);
		}),
	);

	// 3. list_files ---------------------------------------------------------
	server.registerTool(
		"list_files",
		{
			title: "List files in a repo",
			description:
				"List the files and folders at a path inside one of the user's repos. " +
				"Leave path empty for the repo root. Use read_file to see a file's contents.",
			inputSchema: z.object({
				repo: repoInput,
				path: z.string().optional().describe('Folder path inside the repo, for example "src". Empty means the root.'),
				branch: branchInput,
			}),
			annotations: READ_ONLY,
		},
		safely(async ({ repo, path, branch }: { repo: string; path?: string; branch?: string }) => {
			const ref = branch ? `?ref=${encodeURIComponent(branch)}` : "";
			const items = await github(token, "GET", `${repoPath(repo)}/contents/${encodePath(path ?? "")}${ref}`);
			if (!Array.isArray(items)) {
				return ok(`"${path}" is a file, not a folder (${items.size} bytes). Use read_file to read it.`);
			}
			if (items.length === 0) return ok("This folder is empty.");
			const sorted = [...items].sort((a, b) =>
				a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1,
			);
			const lines = sorted.map((i) => (i.type === "dir" ? `[folder] ${i.path}/` : `[file]   ${i.path} (${i.size} bytes)`));
			return ok(`${repo}/${path ?? ""}\n${lines.join("\n")}`);
		}),
	);

	// 4. read_file ----------------------------------------------------------
	server.registerTool(
		"read_file",
		{
			title: "Read a file from a repo",
			description: "Read the text contents of one file in one of the user's repos.",
			inputSchema: z.object({
				repo: repoInput,
				path: z.string().describe('File path inside the repo, for example "README.md" or "src/index.ts".'),
				branch: branchInput,
			}),
			annotations: READ_ONLY,
		},
		safely(async ({ repo, path, branch }: { repo: string; path: string; branch?: string }) => {
			const ref = branch ? `?ref=${encodeURIComponent(branch)}` : "";
			const file = await github(token, "GET", `${repoPath(repo)}/contents/${encodePath(path)}${ref}`);
			if (Array.isArray(file)) return fail(`"${path}" is a folder. Use list_files to see what is inside.`);
			if (file.type !== "file") return fail(`"${path}" is a ${file.type}, not a normal file.`);
			if (file.encoding !== "base64" || !file.content) {
				return fail(`"${path}" is too large to read through the connector (${file.size} bytes, limit is about 1 MB).`);
			}

			// GitHub sends file contents as base64. Decode to bytes, then to text.
			const bytes = Uint8Array.from(atob(file.content.replace(/\n/g, "")), (c) => c.charCodeAt(0));
			if (bytes.includes(0)) return fail(`"${path}" looks like a binary file (image, archive, etc.), so it cannot be shown as text.`);
			let text = new TextDecoder().decode(bytes);
			let note = "";
			if (text.length > MAX_READ_CHARS) {
				text = text.slice(0, MAX_READ_CHARS);
				note = `\n\n[Cut off: only the first ${MAX_READ_CHARS} characters are shown.]`;
			}
			return ok(`${repo}/${path}:\n\n${text}${note}`);
		}),
	);

	// 5. write_files --------------------------------------------------------
	server.registerTool(
		"write_files",
		{
			title: "Create or update files (one commit)",
			description:
				"Create new files or overwrite existing files in one of the user's repos, all in a single commit with the given message. " +
				"Each file needs its full new contents. This never deletes or renames files, and never force pushes.",
			inputSchema: z.object({
				repo: repoInput,
				message: z.string().min(1).describe("Commit message describing the change."),
				files: z
					.array(
						z.object({
							path: z.string().describe('File path inside the repo, for example "docs/notes.md".'),
							content: z.string().describe("The complete new text content of the file."),
						}),
					)
					.min(1)
					.max(100)
					.describe("The files to create or update (1 to 100)."),
				branch: branchInput,
			}),
			annotations: WRITES,
		},
		safely(
			async (args: { repo: string; message: string; files: { path: string; content: string }[]; branch?: string }) => {
				for (const file of args.files) {
					const problem = checkFilePath(file.path);
					if (problem) return fail(problem);
				}
				const paths = args.files.map((f) => f.path);
				if (new Set(paths).size !== paths.length) return fail("The same file path appears twice. List each file once.");

				const result = await commitFiles({
					token,
					owner,
					repo: args.repo,
					branch: args.branch,
					message: args.message,
					files: args.files,
				});
				return ok(
					`Committed ${args.files.length} file(s) to ${args.repo} on branch ${result.branch}:\n` +
						`${paths.map((p) => `* ${p}`).join("\n")}\n${result.commitUrl}`,
				);
			},
		),
	);

	// 6. setup_project ------------------------------------------------------
	server.registerTool(
		"setup_project",
		{
			title: "Set up a new project repo",
			description:
				"Main shortcut for starting a new project from a Trello card. Creates a new PRIVATE repo and adds, in one commit: " +
				"CLAUDE.md, _INSTRUCTIONS/PHASE1.md (plus PHASE2.md and so on when the prompt has \"PROMPT: PHASE\" headings) " +
				"with tracking sections, a .gitignore and a short README. Pass the full card prompt text unchanged. Returns the repo URL.",
			inputSchema: z.object({
				name: z.string().describe('Repo name: letters, numbers, ".", "_" and "-" only, for example "photo-app".'),
				description: z.string().describe("Short one line description of the project."),
				prompt: z.string().min(1).describe("The full prompt text from the Trello card, copied exactly."),
			}),
			annotations: WRITES,
		},
		safely(async (args: { name: string; description: string; prompt: string }) => {
			const problem = checkRepoName(args.name);
			if (problem) return fail(problem);

			// Step 1: create the private repo (with a starter README so it has a first commit).
			const repo = await github(token, "POST", "/user/repos", {
				name: args.name,
				description: args.description,
				private: true,
				auto_init: true,
			});

			// Step 2: add the project files in one commit. A brand new repo can take a
			// moment before its branch is ready, so we retry a few times.
			const files = projectFiles(args.name, args.description, args.prompt);
			let lastError: unknown;
			for (let attempt = 0; attempt < 4; attempt++) {
				try {
					await commitFiles({ token, owner, repo: args.name, message: "Set up project structure", files });
					return ok(
						`Created private repo ${repo.full_name} with ${files.length} files:\n` +
							`${files.map((f) => `* ${f.path}`).join("\n")}\n\nRepo URL: ${repo.html_url}`,
					);
				} catch (error) {
					lastError = error;
					await new Promise((resolve) => setTimeout(resolve, 1500));
				}
			}
			const reason = lastError instanceof Error ? lastError.message : "unknown error";
			return fail(
				`The repo was created (${repo.html_url}) but adding the project files failed: ${reason} ` +
					"You can retry by asking Claude to write the files with write_files.",
			);
		}),
	);
}
