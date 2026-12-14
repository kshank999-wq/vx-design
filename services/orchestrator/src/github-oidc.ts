/**
 * Verifies a GitHub Actions identity token (an RS256 JWT signed by GitHub naming the repository, branch and workflow it
 * was issued to). The Windows app build proves who it is with one, so no upload secret is stored anywhere.
 */
const ISSUER = "https://token.actions.githubusercontent.com";
export const RELEASE_AUDIENCE = "vx-design-releases";

export interface ReleasePolicy { repository: string; ref: string; workflow: string }
export const RELEASE_POLICY: ReleasePolicy = {
  repository: process.env.RELEASE_REPOSITORY ?? "kshank999-wq/vx-design",
  ref: process.env.RELEASE_REF ?? "refs/heads/claude/practical-davinci-r0wfap",
  workflow: ".github/workflows/windows-app.yml",
};

type Jwk = JsonWebKey & { kid?: string };
let cache: { at: number; keys: Jwk[] } | null = null;

async function keys(force = false): Promise<Jwk[]> {
  if (!force && cache && Date.now() - cache.at < 3600_000) return cache.keys;
  const r = await fetch(`${ISSUER}/.well-known/jwks`);
  if (!r.ok) throw new OidcError(503, "could not fetch GitHub's signing keys");
  cache = { at: Date.now(), keys: ((await r.json()) as { keys: Jwk[] }).keys };
  return cache.keys;
}

export class OidcError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

export interface GithubClaims { iss: string; aud: string | string[]; exp: number; nbf?: number; repository: string; ref: string; sha: string; workflow_ref: string; event_name: string }

export async function verifyGithubOidc(authorization: string | undefined, policy = RELEASE_POLICY,
                                       getKeys: (force?: boolean) => Promise<Jwk[]> = keys): Promise<GithubClaims> {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const parts = token.split(".");
  if (parts.length !== 3) throw new OidcError(401, "a GitHub Actions identity token is required");
  let header: { alg?: string; kid?: string }, claims: GithubClaims;
  try {
    header = JSON.parse(b64url(parts[0]!).toString("utf8"));
    claims = JSON.parse(b64url(parts[1]!).toString("utf8"));
  } catch { throw new OidcError(401, "malformed identity token"); }
  if (header.alg !== "RS256" || !header.kid) throw new OidcError(401, "unexpected token algorithm");
  const jwk = (await getKeys()).find((k) => k.kid === header.kid) ?? (await getKeys(true)).find((k) => k.kid === header.kid);
  if (!jwk) throw new OidcError(401, "unknown signing key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]!), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) throw new OidcError(401, "invalid token signature");
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== ISSUER || !aud.includes(RELEASE_AUDIENCE)) throw new OidcError(401, "wrong token issuer or audience");
  if (claims.exp < now - 30 || (claims.nbf && claims.nbf > now + 30)) throw new OidcError(401, "token expired");
  if (claims.repository?.toLowerCase() !== policy.repository.toLowerCase()) throw new OidcError(403, "this repository may not publish releases");
  if (claims.ref !== policy.ref || claims.event_name === "pull_request") throw new OidcError(403, "only builds of the release branch may publish");
  if (!claims.workflow_ref?.toLowerCase().startsWith(`${policy.repository.toLowerCase()}/${policy.workflow}@`)) {
    throw new OidcError(403, "only the Windows app workflow may publish releases");
  }
  return claims;
}
