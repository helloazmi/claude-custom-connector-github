/**
 * Entry point of the Worker. It wires three things together:
 *
 *   OAuthProvider  The OAuth library. It answers Claude's login related
 *                  requests (discovery, app registration, tokens) and checks
 *                  the access token on every /mcp request.
 *   AuthHandler    Our login pages (/authorize, /callback) and the home page.
 *   /mcp           The MCP server itself, with the GitHub tools.
 *
 * Requests to /mcp without a valid token never reach the tools: the library
 * answers them with "401, please log in" and Claude starts the login flow.
 */

import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { AuthHandler } from "./auth";
import { isAllowedUser, type Props } from "./config";
import { registerTools } from "./tools";

/** Builds the MCP server for one request, with tools bound to the logged in user. */
function createServer() {
	const server = new McpServer(
		{ name: "github-connector", version: "1.0.0" },
		{
			instructions:
				"Tools for managing the user's own GitHub account: list repos, create private repos, " +
				"list and read files, write files in one commit, and set up a new project from a Trello card prompt " +
				"(setup_project). Nothing can be deleted.",
		},
	);
	const props = getMcpAuthContext()?.props as Props | undefined;

	// Second lock: only register tools for the allowlisted account.
	if (props && isAllowedUser(props.login)) {
		registerTools(server, props);
	}
	return server;
}

const mcpHandler = createMcpHandler(createServer);

/** Handles /mcp. The OAuth library has already checked the token before this runs. */
const apiHandler = {
	fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
		const props = (ctx as ExecutionContext & { props?: Props }).props;
		if (!isAllowedUser(props?.login)) {
			return Response.json(
				{ error: "forbidden", error_description: "This connector is private. Your GitHub account is not allowed." },
				{ status: 403 },
			);
		}
		return mcpHandler(request, bindings, ctx);
	},
} satisfies ExportedHandler<Env>;

export default new OAuthProvider<Env>({
	apiRoute: "/mcp",
	apiHandler,
	defaultHandler: AuthHandler as any, // our login pages
	authorizeEndpoint: "/authorize",
	tokenEndpoint: "/token",
	// Lets Claude register itself automatically (no client ID for you to copy).
	clientRegistrationEndpoint: "/register",
	// The exact URL Claude connects to. Every token is tied to it.
	resourceMetadata: { resource: env.MCP_RESOURCE },
});
