<img src="brand/logo.svg" width="80" alt="Artifact logo">

# Artifact

A CLI for hosting HTML files you (or your agents) build locally. Upload a finished file, or watch an agent edit a live draft in your browser. A finished file can be private or public. Each host belongs to one GitHub account.

**Agents:** before anything else, run `node --version` and `npm --version`. The CLI requires Node.js 22 or later. If either is missing or Node is too old, tell the user before changing their runtime.

## 1. Install the CLI

Install the released package and verify it. Neither check signs in or creates an artifact:

```sh
npm install --global @arhen/artifact
artifact --help
```

Optional — install the skill for the harness you're running in: `artifact setup pi`, `artifact setup claude`, or `artifact setup codex`. Skip this for a CLI-only install. Setup preserves existing skills; if it reports **Kept existing**, don't overwrite that file. Tell the user to reload their harness.

## 2. Point the CLI at your host

The CLI needs an Artifact host to upload to. If you don't have one yet, set it up first (step 4), then come back.

```sh
export ARTIFACT_ORIGIN=https://artifacts.example.com  # replace with your host
```

## 3. Sign in

```sh
artifact login
```

Open the printed link in your own browser, sign in as the host's GitHub owner, and approve the device. It can then manage its own work for 90 days without asking again. Never ask for credentials in chat. Browser sign-in is separate. Revoke the machine under **Private → Devices**.

**Editing an existing artifact?** Edit its existing local file, then use `artifact update URL FILE` to make a new hosted version, or `artifact open WATCH_URL` for an existing live draft. Do not start a new artifact. If the installed CLI or host does not support the update command, stop rather than uploading a duplicate.

## 4. Daily use

| Command | What it does |
| --- | --- |
| `artifact upload report.html` | Upload a finished file (private; add `--public` for public) |
| `artifact start "Title"` | Start a live draft (`--public` lets anyone watch) |
| `artifact publish "$WATCH_URL"` | Publish the live draft as a fixed version |
| `artifact update "$LATEST_URL" revised.html` | Upload a new version of an existing artifact |
| `artifact files` | This device's editions, newest first |
| `artifact share "$PRIVATE_URL"` | Secret 24-hour preview link |
| `artifact make-public "$PRIVATE_URL"` | Move a private item to Public |
| `artifact delete "$EDITION_URL"` | Permanently remove one edition |

Local builds need no Artifact account or sign-in. See the [CLI reference](cli/README.md) for live drafts, grants, uninstall, and every option.

| Build mode | Who can watch while the agent works? |
| --- | --- |
| Local (default) | No watch URL. The file stays on your machine. |
| Private live | Only you, signed in as the owner. |
| Public live | Anyone with the URL. Viewers cannot edit. |

When the work is ready, choose **private**, **public**, or **neither**. Publishing a snapshot does not change who can watch the live draft.

## Self-hosting on Cloudflare

From the repository root, use Node.js 22.12+ and a Cloudflare account with R2 enabled. Cloudflare Workers are the only supported host today.

1. Run `npm ci`. Set `ARTIFACT_DOMAIN`, `ARTIFACT_WORKER`, and `ARTIFACT_BUCKET` to your domain, Worker name, and a dedicated **private** bucket. Share cards use the Cloudflare Images binding (the free Images plan is enough); without it, links use the built-in card.
2. Register a [GitHub OAuth app](https://github.com/settings/applications/new) with callback `https://YOUR_DOMAIN/auth/callback`. Copy [.dev.vars.example](.dev.vars.example) with `(umask 077; cp -n .dev.vars.example .dev.vars)`. Set your numeric GitHub ID and OAuth credentials. Generate separate keys for `SESSION_SECRET` and `UPLOAD_TOKEN` with `openssl rand -hex 32`. Never give these keys to agents.
3. Run `npm run release:check`, then `npx cf deploy --dry-run --profile YOUR_PROFILE`. Verify the account, domain, and bucket before deploying with `npx cf deploy --profile YOUR_PROFILE --secrets-file .dev.vars`.
4. Set `ARTIFACT_ORIGIN` on every machine that uses the host, then run `artifact login` (step 3).

## Building from source

For development and customization only — most users should install the released package (step 1).

To run the CLI from this checkout, use Node.js 22.12+:

```sh
npm ci && npm run build:cli && npm install --global ./cli
artifact --help
```

`artifact-build` is a separate launcher that spawns its own two Pi subprocesses to build an artifact — you don't combine it with your own agents. In a terminal it asks for local, private live, or public live; Enter defaults to local. `--no-live` saves `artifact.html` locally without contacting the host; `--live` streams edits to an owner-only watch URL; `--live=public` shares in-progress edits with anyone who has the URL. At completion it asks whether to upload the local file or publish the live draft. `ARTIFACT_MODEL` optionally selects the Pi model. See the [CLI reference](cli/README.md) for details.

## Architecture

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/architecture.png">
  <img src="brand/architecture.gif" alt="Browsers and the CLI connect to a Cloudflare Worker. GitHub verifies the owner. The Worker checks device trust with the Approvals Durable Object, routes edits to a LiveRoom Durable Object, and serves files from a private R2 bucket. Each room writes its published snapshots to R2.">
</picture>

The owner's editor syncs over WebSockets. Public viewers use a read-only HTTPS feed; neither viewers nor agents connect directly to storage.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/workflow-still.png">
  <img src="brand/workflow.gif" alt="A coastal report takes shape on a laptop. In optional live mode, two agents edit it in a browser backed by a Worker and Durable Object. Publishing stores a separate fixed copy in R2.">
</picture>

**Link previews:** Public artifact pages serve their own Open Graph and Twitter metadata, and each public artifact gets a share card created with it: the artifact title, plus its first image when it has one. For HTML, write a descriptive `<title>` near the start of the document; existing reports can also use their first heading. The cover is `og:image` when it points at a public raster image's `/public/<id>/preview` URL on this host, otherwise the first `<img>`, including inline data URIs. Remote images are never fetched. No description is published. Non-Latin titles use Noto Sans SC, Noto Sans KR and Noto Emoji from a pinned CDN copy; if those cannot be fetched the card falls back to the built-in Artifact card, as it does without the Cloudflare Images binding. Private and secret-share links do not publish content previews.

[Security and release checks](SECURITY.md) · [MIT license](LICENSE)
