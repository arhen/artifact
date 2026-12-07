<img src="brand/logo.svg" width="80" alt="Artifact logo">

# Artifact

Build HTML files locally, or watch an agent edit a live draft in your browser. A finished file can be private or public. Each host belongs to one GitHub account.

## For agents: install the CLI

1. Run `node --version` and `npm --version`. The CLI requires Node.js 22 or later. If either is missing or Node is too old, tell the user before changing their runtime.
2. Install the released package and verify both commands. Neither check signs in or creates an artifact:

   ```sh
   npm install --global https://github.com/arhen/artifact/releases/download/v0.4.2/arhen-artifact-0.4.2.tgz
   artifact --help
   artifact-build --help
   ```

   If the user wants the code from this checkout instead, use Node.js 22.12+ and run `npm ci && npm run build:cli && npm install --global ./cli` from the repository root, then run the same two checks.

3. Install the skill for the harness you’re running in: `artifact setup pi`, `artifact setup claude`, or `artifact setup codex`. Skip this for a CLI-only install. Setup preserves existing skills; if it reports **Kept existing**, don’t overwrite that file. Tell the user to reload their harness.
4. Stop here for local use. If the user also wants uploads or live drafts, use their chosen host for `ARTIFACT_ORIGIN` and have them approve `artifact login` in their own browser. Never ask for credentials in chat.

**Editing an existing artifact?** Edit its existing local file, then use `artifact update URL FILE` to make a new hosted version, or `artifact open WATCH_URL` for an existing live draft. Do not start a new artifact. If the installed CLI or host does not support the update command, stop rather than uploading a duplicate.

After installation, follow the [agent skill](cli/skills/artifact/SKILL.md) to build an artifact. See the [CLI reference](cli/README.md) for updates and uninstall instructions.

## Architecture

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/architecture.png">
  <img src="brand/architecture.gif" alt="Browsers and the CLI connect to a Cloudflare Worker. GitHub verifies the owner. The Worker checks device trust with the Approvals Durable Object, routes edits to a LiveRoom Durable Object, and serves files from a private R2 bucket. Each room writes its published snapshots to R2.">
</picture>

The owner’s editor syncs over WebSockets. Public viewers use a read-only HTTPS feed; neither viewers nor agents connect directly to storage.

## Build and share

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/workflow-still.png">
  <img src="brand/workflow.gif" alt="A coastal report takes shape on a laptop. In optional live mode, two agents edit it in a browser backed by a Worker and Durable Object. Publishing stores a separate fixed copy in R2.">
</picture>

Local builds need no Artifact account. To upload files or create live drafts from a trusted machine, set your host and sign in once:

```sh
export ARTIFACT_ORIGIN=https://artifacts.example.com  # replace with your host
artifact login
```

Approve the machine as the GitHub owner. It can then manage its own work for 90 days without asking again. Browser sign-in is separate. Revoke the machine under **Private → Devices**.

| Build mode | Who can watch while the agent works? |
| --- | --- |
| Local (default) | No watch URL. The file stays on your machine. |
| Private live | Only you, signed in as the owner. |
| Public live | Anyone with the URL. Viewers cannot edit. |

When the work is ready, choose **private**, **public**, or **neither**. Publishing a snapshot does not change who can watch the live draft.

**Link previews:** Public artifact pages serve their own Open Graph and Twitter metadata, and each public artifact gets a share card created with it: the artifact title, plus its first image when it has one. For HTML, write a descriptive `<title>` near the start of the document; existing reports can also use their first heading. The cover is `og:image` when it points at a public raster image’s `/public/<id>/preview` URL on this host, otherwise the first `<img>`, including inline data URIs. Remote images are never fetched. No description is published. Non-Latin titles use Noto Sans SC, Noto Sans KR and Noto Emoji from a pinned CDN copy; if those cannot be fetched the card falls back to the built-in Artifact card, as it does without the Cloudflare Images binding. Private and secret-share links do not publish content previews.

For an existing private item, **Share preview** gives someone a revocable link to that item only. **Move to Public** lists it for everyone and retires the private URL and its preview links.

## Self-hosting

From the repository root, use Node.js 22.12+ and a Cloudflare account with R2 enabled.

1. Run `npm ci`. Set `ARTIFACT_DOMAIN`, `ARTIFACT_WORKER`, and `ARTIFACT_BUCKET` to your domain, Worker name, and a dedicated **private** bucket. Share cards use the Cloudflare Images binding (the free Images plan is enough); without it, links use the built-in card.
2. Register a [GitHub OAuth app](https://github.com/settings/applications/new) with callback `https://YOUR_DOMAIN/auth/callback`. Copy [.dev.vars.example](.dev.vars.example) with `(umask 077; cp -n .dev.vars.example .dev.vars)`. Set your numeric GitHub ID and OAuth credentials. Generate separate keys for `SESSION_SECRET` and `UPLOAD_TOKEN` with `openssl rand -hex 32`. Never give these keys to agents.
3. Run `npm run release:check`, then `npx cf deploy --dry-run --profile YOUR_PROFILE`. Verify the account, domain, and bucket before deploying with `npx cf deploy --profile YOUR_PROFILE --secrets-file .dev.vars`.

[Security and release checks](SECURITY.md) · [MIT license](LICENSE)
