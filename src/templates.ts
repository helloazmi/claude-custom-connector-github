/**
 * The starter files that setup_project writes into a brand new repo.
 * Plain text templates, so they are easy to edit to your taste.
 */

import type { FileToWrite } from "./github";

/** The tracking sections every phase file gets. */
const TRACKING_SECTIONS = `## Status
Not started.

## Decisions made
None yet.

## Progress log
* Project set up by the GitHub connector.

## Open issues
None yet.

## Next steps
1. Read this prompt and plan the work.
`;

/**
 * Split a Trello card prompt into phases.
 *
 * A new phase starts at a line that begins with "PROMPT: PHASE <number>",
 * for example "PROMPT: PHASE 2", "## PROMPT: PHASE 3" or "**PROMPT: PHASE 2B**".
 * The number becomes the file name, so "PHASE 2" becomes PHASE2.md.
 * Any text before the first heading is kept at the top of the first phase.
 * If there are no headings, the whole prompt becomes PHASE1.md.
 */
export function splitPhases(prompt: string): { id: string; text: string }[] {
	const heading = /^[\s#>*_]*PROMPT:\s*PHASE\s*([0-9]+[A-Za-z]?)\b.*$/gim;
	const matches = [...prompt.matchAll(heading)];

	if (matches.length === 0) {
		return [{ id: "1", text: prompt.trim() }];
	}

	const phases: { id: string; text: string }[] = [];
	matches.forEach((match, i) => {
		const start = i === 0 ? 0 : match.index!; // first phase also keeps any intro text
		const end = i + 1 < matches.length ? matches[i + 1].index! : prompt.length;
		const id = match[1].toUpperCase();
		const text = prompt.slice(start, end).trim();

		// The same phase heading twice: append to the existing phase instead of overwriting.
		const existing = phases.find((p) => p.id === id);
		if (existing) existing.text += `\n\n${text}`;
		else phases.push({ id, text });
	});
	return phases;
}

function phaseFile(projectName: string, phaseId: string, text: string): string {
	return `# PHASE ${phaseId}: ${projectName}

${TRACKING_SECTIONS}
---

## The prompt (verbatim)

${text}
`;
}

function claudeMd(projectName: string, description: string, phaseIds: string[]): string {
	return `# CLAUDE.md

## What this project is
${projectName}: ${description}

## Standing rules
1. All prompts, phases, plans and tracking live in \`_INSTRUCTIONS/\`. Read the current phase file before doing anything.
2. Update the current phase file (Status, Decisions made, Progress log, Open issues, Next steps) after planning, after each step, and at the end.
3. Never commit secrets (.env, .dev.vars, keys, tokens). Never commit big media or model files.
4. Keep the code simple and well commented. Ask before adding anything beyond the agreed scope.

## Current phase
PHASE ${phaseIds[0]}: see \`_INSTRUCTIONS/PHASE${phaseIds[0]}.md\`.${
		phaseIds.length > 1 ? `\nLater phases: ${phaseIds.slice(1).map((id) => `PHASE${id}.md`).join(", ")}.` : ""
	}
`;
}

function readme(projectName: string, description: string): string {
	return `# ${projectName}

${description}

## Where things are
* \`CLAUDE.md\`: short guide for Claude working in this repo.
* \`_INSTRUCTIONS/\`: the full prompt for each phase, with status and progress tracking.
`;
}

/**
 * A .gitignore that always blocks secrets and big media and model files,
 * plus extra sections when the prompt mentions Node or Python.
 */
function gitignore(prompt: string): string {
	const text = prompt.toLowerCase();
	const sections: string[] = [
		`# Secrets
.env
.env.*
!.env.example
.dev.vars
*.pem
*.key
*.p12
*.token
secrets.*
credentials.json`,
		`# Video
*.mp4
*.mov
*.avi
*.mkv
*.webm
*.m4v`,
		`# Audio
*.mp3
*.wav
*.flac
*.aac
*.m4a
*.ogg`,
		`# AI models and big data
*.gguf
*.safetensors
*.ckpt
*.pt
*.pth
*.onnx
*.h5
*.tflite
models/`,
		`# OS and editor clutter
.DS_Store
Thumbs.db
.vscode/
.idea/
*.log`,
	];

	if (/\b(node|npm|javascript|typescript|react|next\.?js|vite|cloudflare|worker)/.test(text)) {
		sections.push(`# Node
node_modules/
dist/
build/
.next/
.wrangler/`);
	}
	if (/\b(python|pip|django|flask|fastapi|jupyter)/.test(text)) {
		sections.push(`# Python
__pycache__/
*.pyc
.venv/
venv/
.ipynb_checkpoints/`);
	}

	return sections.join("\n\n") + "\n";
}

/** Every file setup_project commits, ready for commitFiles(). */
export function projectFiles(projectName: string, description: string, prompt: string): FileToWrite[] {
	const phases = splitPhases(prompt);
	return [
		{ path: "CLAUDE.md", content: claudeMd(projectName, description, phases.map((p) => p.id)) },
		...phases.map((p) => ({
			path: `_INSTRUCTIONS/PHASE${p.id}.md`,
			content: phaseFile(projectName, p.id, p.text),
		})),
		{ path: ".gitignore", content: gitignore(prompt) },
		{ path: "README.md", content: readme(projectName, description) },
	];
}
