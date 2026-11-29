# Artifact CLI

Node 22+; no runtime dependencies. Install with `npm install --global @arhen/artifact`, or from the host source checkout with `npm ci && npm run build:cli && npm install --global ./cli`. This package provides two commands; only `artifact-build` needs an authenticated Pi CLI on PATH.

### Optional skill setup

For a guided install:

```sh
npm install --global @arhen/artifact && artifact setup
```

Choose **pi**, **claude**, **codex**, or any combination. Press **Enter** for CLI only. Plain npm install never prompts or writes to a harness directory. You can also run `artifact setup pi claude` later or in automation. Setup needs no account, host, or token; instructions do not grant authorization.

Setup copies `artifact/SKILL.md` into the selected user skills directory: `~/.pi/agent/skills` for Pi, `~/.claude/skills` for Claude Code, or `~/.agents/skills` for Codex. Pi and Claude respect `PI_CODING_AGENT_DIR` and `CLAUDE_CONFIG_DIR`, respectively. The Codex directory is shared: Pi and other compatible harnesses may discover it too. Existing files are never overwritten. To uninstall, remove the installed file printed by setup. To update, back up your edits, remove the old file and rerun setup. Reload your harness after installation.

### Start a build

```sh
export ARTIFACT_ORIGIN=https://artifacts.example.com
artifact start "Launch checklist"
```

On your phone or laptop, open the printed link, sign in to **your own** host with GitHub and confirm the terminal code. The CLI then prints two URLs and two **grant file paths**, not bearer tokens. Do not redirect the approval link/code into a public log. No global sign-in, editor plugin, or master upload token is required. Each request needs a fresh approval; another terminal gets a different room.

```sh
artifact state "$GRANT_FILE"
printf '%s' '{"find":"","replace":"<h1 id=title>Launch</h1>","target":"title"}' | artifact edit "$GRANT_FILE"
printf '%s' '{"target":"title","status":"Editing heading"}' | artifact presence "$GRANT_FILE"
```

Use one grant per agent. Each grants read/edit access to one draft for an hour and cannot publish. Store grant files only on a trusted device. They live under `~/.artifact-grants`; remove your run's directory when finished. POSIX files are owner-only; on Windows keep the user profile protected by OS ACLs. Sandboxes and remote devices do not share your filesystem. For an existing room on another device the owner can issue a separate token from its web UI and use the HTTP API; don't share the master token.

`artifact skill` prints the bundled instructions for inspection or manual installation in another harness. `artifact-build "brief"` starts two Pi subprocesses, streams private edits by default, and supports `--no-live`. `ARTIFACT_MODEL` optionally selects the Pi model. Only use `ARTIFACT_UPLOAD_TOKEN` for trusted automation pinned to your own origin: it bypasses per-build approval and also permits standalone uploads.
