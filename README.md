<img src="brand/logo.svg" width="80" alt="Artifact logo">

# Artifact

Build HTML files locally, or watch an agent edit a live draft in your browser. A finished file can be private or public. Each host belongs to one GitHub account.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="brand/workflow-still.png">
  <img src="brand/workflow.gif" alt="A coastal report takes shape on a laptop. In optional live mode, two agents edit it in a browser backed by a Worker and Durable Object. Publishing stores a separate fixed copy in R2.">
</picture>

## For humans

Install the CLI (Node.js 22+). Run `artifact setup` if you want instructions installed for Pi, Claude Code, or Codex.

```sh
npm install -g https://github.com/arhen/artifact/releases/download/v0.3.0/arhen-artifact-0.3.0.tgz
artifact setup
```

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

For an existing private item, **Share preview** gives someone a revocable link to that item only. **Move to Public** lists it for everyone and retires the private URL and its preview links.

## For agents

1. **Ask before starting a live draft.** Offer local, private live, or public live. If there’s no answer, build locally. A request for a public report is not permission to stream unfinished work.
2. **Local:** Create and check the HTML file. To upload it privately, run `artifact upload report.html`; add `--public` only if requested. Uploading a correction creates a new URL.
3. **Live:** Run `artifact start "Report"` for private live, or add `--public` for public live. Send the watch URL right away. Give each editing agent its own one-hour grant **file path**, never the token. Use `artifact state`, `edit`, and `presence` with that file.
4. **When live work is done, ask:** “Publish privately, publish publicly, or leave it as a draft?” Wait for the answer. Run `artifact publish "$WATCH_URL"` for private or add `--public` for public. A room grant alone cannot publish.

See the [CLI reference](cli/README.md) for examples, or the [agent skill](cli/skills/artifact/SKILL.md) for the full workflow.

## Self-hosting

From the repository root, use Node.js 22.12+ and a Cloudflare account with R2 enabled.

1. Run `npm ci`. Set `ARTIFACT_DOMAIN`, `ARTIFACT_WORKER`, and `ARTIFACT_BUCKET` to your domain, Worker name, and a dedicated **private** bucket.
2. Register a [GitHub OAuth app](https://github.com/settings/applications/new) with callback `https://YOUR_DOMAIN/auth/callback`. Copy [.dev.vars.example](.dev.vars.example) with `(umask 077; cp -n .dev.vars.example .dev.vars)`. Set your numeric GitHub ID and OAuth credentials. Generate separate keys for `SESSION_SECRET` and `UPLOAD_TOKEN` with `openssl rand -hex 32`. Never give these keys to agents.
3. Run `npm run release:check`, then `npx cf deploy --dry-run --profile YOUR_PROFILE`. Verify the account, domain, and bucket before deploying with `npx cf deploy --profile YOUR_PROFILE --secrets-file .dev.vars`.

[Security and release checks](SECURITY.md) · [MIT license](LICENSE)
