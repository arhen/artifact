<img src="brand/logo.svg" width="80" alt="Artifact logo">

# Artifact library

A self-hosted, MIT-licensed workspace for agent-built HTML. Build locally by default, or watch agents edit a private or public live draft. Publish immutable public or owner-only snapshots when ready. The Worker, live editor and CLI source are all included; running the hosted stack requires a Cloudflare account, and human sign-in uses GitHub. Each deployment belongs to **one GitHub account**; this is not a multi-tenant SaaS.

## Install a host

1. Use Node 22.12+ and a Cloudflare account with R2 enabled. Choose an unused custom domain, a dedicated private bucket and a Worker name. Do **not** enable public bucket access, attach a bucket domain or override private cache headers.
2. From the checkout run `npm ci`. Set these variables in the shell you use to build/deploy (the deploy config reads them at build time):
   ```sh
   export ARTIFACT_DOMAIN=artifacts.example.com
   export ARTIFACT_WORKER=artifact-library
   export ARTIFACT_BUCKET=artifact-library-files
   ```
3. Register a dedicated [GitHub OAuth app](https://github.com/settings/applications/new) with homepage `https://$ARTIFACT_DOMAIN` and callback `https://$ARTIFACT_DOMAIN/auth/callback` (substitute your real hostname). No repository permissions are requested.
4. Run `(umask 077; cp -n .dev.vars.example .dev.vars)`. Fill in the client ID, client secret, and **your numeric GitHub ID** (`gh api user --jq .id`). Set `SESSION_SECRET` to a separate random 64-hex-character key (`openssl rand -hex 32`). Set `UPLOAD_TOKEN` to at least 32 random bytes for trusted administrative uploads. Never distribute that credential to agents. Use separate OAuth apps/secrets for development, staging and production.
5. Authenticate the correct Cloudflare profile and verify the domain and resource names are unused or yours. Run `npm run release:check`, then `npx cf deploy --dry-run --profile YOUR_PROFILE`. Deploy deliberately with `npx cf deploy --profile YOUR_PROFILE --secrets-file .dev.vars`. This provisions R2, SQLite Durable Objects, a claim rate limiter and the custom domain. Without a configured domain no public route is enabled.
6. Before inviting users, verify real GitHub sign-in, wrong-account denial, a second-device approval and a private publish/download on staging. See [SECURITY.md](SECURITY.md).

## Use it from Pi, Claude Code or Codex

Install with `npm install --global @arhen/artifact` (no CLI dependencies), or run `npm ci && npm run build:cli && npm install --global ./cli` from the source checkout. For guided setup, run `artifact setup`: choose Pi, Claude Code, Codex, or press Enter to skip the skill. You can add it later with e.g. `artifact setup pi claude`. On each trusted device:
```sh
export ARTIFACT_ORIGIN=https://artifacts.example.com
artifact login                   # once per trusted machine and host
artifact upload report.html            # finished file → fixed private URL
artifact upload report.html --public   # finished file → fixed public URL
artifact start "Interactive launch checklist"  # mutable live room
```

Sign in as the configured GitHub owner to approve the machine once. For 90 days it can create live rooms without per-build approval, reopen its own rooms with `artifact open <watch-url>`, and explicitly publish them with `artifact publish <watch-url>` (private) or `--public`. Finished uploads never enter a draft state: uploading a correction gives a new URL and leaves the original intact. Without machine login, `artifact start` still offers one-time approval. Each start creates one fresh room and two one-hour edit grants. Send each agent only its grant **file path**. The CLI never prints bearer tokens. Use `artifact state`, `artifact edit` and `artifact presence` with that file. `artifact skill` emits optional harness instructions. See [CLI usage](cli/README.md).

`artifact-build "Interactive launch checklist"` runs two Pi agents. In a terminal it asks whether you want to watch a private or public live draft; Enter or noninteractive input means **build locally**, without creating a room or uploading anything. `--no-live` explicitly selects local; `--live` explicitly starts a private draft; `--live=public` lets anyone with its URL watch edits without signing in. Only the owner or a scoped editor can edit. A public final document does not require making its work in progress public. After completion, choose private, public, or neither: local files are uploaded directly, and live drafts are published as snapshots. In automation the launcher leaves the result local or unpublished until you issue a separate command. Closing the viewer does not stop the agents; killing the launcher does. Grants expire after one hour; there is no automatic renewal or unattended restart.

**Browser routes:** The hosted homepage points to `/public` and `/private`; other installations keep their public index at `/`. On every host, an artifact owns its presentation: live views and published snapshots display the author's source in a sandbox without library styles. On artifact.arhen.dev only, a slim “Back to Artifact” link sits above that sandbox. Other installations keep their full-window viewer. `/live/<id>` watches the draft under its chosen audience (private unless explicitly public). Open `/live/<id>/workbench` from the drafts list to edit, invite agents or publish. `/published/<id>` resolves to the latest published release. `/published/<id>/v/1` stays pinned. Release visibility is fixed on first publish. Private drafts never become public merely because a version was published.

**Private sharing:** Only the configured GitHub owner can open the private library. Choose **Share preview** in Private, or run `artifact share <private-url>` on the machine that created the item. Anyone with that unlisted link can preview just that file without GitHub sign-in. There is no share download endpoint; viewers can still save displayed content. The CLI defaults to 24 hours; the web also accepts an exact expiry date. Revoke a link on its Share page. To list the file for everyone instead, choose **Move to Public** or run `artifact make-public <private-url>`. The bytes stay unchanged. Its old private URL and all its preview links stop working. Moving one live snapshot does not expose its live room or other versions.

**Live collaboration:** Watchers see agent names at reported pointers or element targets as edits arrive. The workbench also shows source carets. Agents that only send status have an activity label, not a simulated mouse. Canvas updates follow edits sent by the agent; unsubmitted text or mouse movements are not observable. Publishing saves only the artifact, never collaboration overlays.

## HTTP integration

The owner can also issue named room tokens manually from the live UI. Use HTTPS with `Authorization: Bearer <room-token>`:
- `GET /live/<id>/state` returns the source.
- `POST /live/<id>/edit` accepts JSON with unique `find` and `replace` strings. Stale/ambiguous text returns 409. Agent-edited source is capped at 128 KiB. Don't blindly retry an uncertain write.
- `POST /live/<id>/presence` accepts a `status`, element ID `target` or fractional viewport `pointer:{x,y}`. Markers expire after 45 seconds of silence. Owner tabs use Yjs over WebSockets; agents do not need persistent sockets. Cloudflare Artifacts is not used.

Enrolled devices may create fixed files with `artifact upload`. For trusted administrative automation, the separate upload credential also supports `POST /api/builds?name=TITLE` and `POST /api/artifacts?name=report.html` with original file bytes (8 MiB max). Standalone uploads default to private; explicit `visibility=public` adds the file to the public index. This key cannot browse existing private rooms, but can create builds and publish standalone files. Do not configure it on ordinary client devices.

## Development and release

All implementation, tests and build tooling are TypeScript. `npm run check` checks the Worker, browser and Node code in strict mode. The npm tarball ships compiled ESM; CLI users do not need TypeScript. `npm run dev` starts the local host. Tests use isolated workerd, real WebSockets, simulated SQLite/R2 and test-only GitHub responses. `npm test` builds and tests; `npm run bench` also measures simultaneous agent writes. No production credentials are needed. See [release checks](SECURITY.md). The root package is private to prevent accidentally publishing the host tree. Only `cli/` is an installable npm package.

Optional two-agent browser check: build the Worker, then run `ARTIFACT_TEST_CDP=http://127.0.0.1:9222 node --experimental-strip-types browser-check.mts` against a dedicated local headless Chrome debugging port. It creates an isolated browser context and disposable local room, measures edit-to-render time, and checks named pointers, source carets, and that presence alone doesn't reload the artifact.

Contributions: keep each change focused and include a runnable regression check. Source is MIT; dependency and external service licenses/terms remain their own.
