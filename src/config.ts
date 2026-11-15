/**
 * The few settings that decide WHO can use this connector and WHAT it may do.
 * Kept in one small file on purpose, so they are easy to find and review.
 */

/**
 * The only GitHub account allowed to use this connector.
 * Anyone else is turned away at login (no token is ever issued to them),
 * and every single tool call checks this again.
 * GitHub usernames are not case sensitive, so we compare in lowercase.
 */
export const ALLOWED_GITHUB_USERNAMES: readonly string[] = ["helloazmi"];

/**
 * The permission (scope) we ask GitHub for when you log in.
 *
 * "repo" lets the connector read and write your repos and create new ones.
 * We deliberately do NOT ask for "delete_repo", so even if something went
 * wrong, GitHub itself would refuse to delete a repository.
 * We also do not ask for "workflow", so files in .github/workflows are protected.
 */
export const GITHUB_SCOPE = "repo";

/** Returns true only for an allowlisted GitHub username. */
export function isAllowedUser(login: string | undefined | null): boolean {
	if (!login) return false;
	return ALLOWED_GITHUB_USERNAMES.some((allowed) => allowed.toLowerCase() === login.toLowerCase());
}

/**
 * What the login step stores (encrypted) with each Claude access token.
 * The tools read this to know who you are and to call GitHub for you.
 */
export type Props = {
	login: string;
	name: string;
	accessToken: string;
};
