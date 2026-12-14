import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import { RELEASE_AUDIENCE, verifyGithubOidc } from "../src/github-oidc.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" } as JsonWebKey & { kid: string };
const keys = async () => [jwk];
const policy = { repository: "acme/app", ref: "refs/heads/rel", workflow: ".github/workflows/windows-app.yml" };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function token(over: Record<string, unknown> = {}, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "https://token.actions.githubusercontent.com", aud: RELEASE_AUDIENCE, exp: now + 300, nbf: now - 5,
    repository: "acme/app", ref: "refs/heads/rel", sha: "abc", event_name: "push",
    workflow_ref: "acme/app/.github/workflows/windows-app.yml@refs/heads/rel", ...over };
  const head = `${b64({ alg: "RS256", kid })}.${b64(claims)}`;
  return `Bearer ${head}.${createSign("RSA-SHA256").update(head).sign(privateKey).toString("base64url")}`;
}

test("accepts the release workflow's own identity token", async () => {
  assert.equal((await verifyGithubOidc(token(), policy, keys)).sha, "abc");
});

test("refuses anything else", async () => {
  const no = (t: string | undefined, re: RegExp) => assert.rejects(verifyGithubOidc(t, policy, keys), re);
  await no(undefined, /required/);
  await no(token({ repository: "evil/app" }), /repository/);
  await no(token({ ref: "refs/heads/main" }), /branch/);
  await no(token({ event_name: "pull_request" }), /branch/);
  await no(token({ workflow_ref: "acme/app/.github/workflows/other.yml@refs/heads/rel" }), /workflow/);
  await no(token({ aud: "someone-else" }), /audience/);
  await no(token({ exp: 1 }), /expired/);
  await no(token({}, "other"), /unknown signing key/);
  const t = token(); await no(t.slice(0, -4) + "AAAA", /signature/);
});
