# Artifact CLI

Node 22+; no runtime dependencies. Install with `npm install --global @arhen/artifact`, or from the host source checkout with `npm ci && npm run build:cli && npm install --global ./cli`. This package provides two commands; only `artifact-build` needs an authenticated Pi CLI on PATH.

### Optional skill setup

For a guided install:

```sh
npm install --global @arhen/artifact && artifact setup
```

Choose **pi**, **claude**, **codex**, or any combination. Press **Enter** for CLI only. Plain npm install never prompts or writes to a harness directory. You can also run `artifact setup pi claude` later or in automation. Setup needs no account, host, or token; instructions do not grant authorization.

Setup copies `artifact/SKILL.md` into the selected user skills directory: `~/.pi/agent/skills` for Pi, `~/.claude/skills` for Claude Code, or `~/.agents/skills` for Codex. Pi and Claude respect `PI_CODING_AGENT_DIR` and `CLAUDE_CONFIG_DIR`, respectively. The Codex directory is shared: Pi and other compatible harnesses may discover it too. Existing files are never overwritten. To uninstall, remove the installed file printed by setup. To update, back up your edits, remove the old file and rerun setup. Reload your harness after installation.

### Choose a fixed file or a live room

On an enrolled machine, upload a finished file directly. Neither command creates a draft:
```sh
artifact upload report.html           # fixed private URL
artifact upload report.html --public  # fixed public URL
```
Uploading revised bytes (even under the same filename) creates a **new** fixed URL. Older URLs keep serving the original bytes. Only Live has a mutable draft.

For your machine’s private file or snapshot:
```sh
artifact share "$PRIVATE_URL"         # secret preview link; expires in 24 hours
artifact make-public "$PRIVATE_URL"   # move to Public; retire private URL and share links
```
Use `--expires-in HOURS` or `--no-expiry` on `share` to change the lifetime. Share only the returned link with the intended recipient. It allows preview, not a download endpoint. Web equivalents: **Private → Share preview** and **Move to Public**.

### Start a live build

```sh
export ARTIFACT_ORIGIN=https://artifacts.example.com
artifact start "Launch checklist"
```

On a personal machine, run `artifact login` once first. Open the printed link on your own host, sign in as its GitHub owner, and confirm the code. This enrolls the machine for 90 days. Both `artifact start` and `artifact-build` then create new private live rooms immediately. If you skip login, each build uses one-time approval instead.

`artifact start` prints the watch/release URLs and two **grant file paths**, not bearer tokens. Agents edit the live draft with those grants. To continue an existing machine-created room, use `artifact open "$WATCH_URL"` to issue fresh one-hour grants **for the same room**.

### Publish from an enrolled machine

```sh
artifact publish "$WATCH_URL"             # private snapshot
artifact publish "$OTHER_WATCH_URL" --public  # public snapshot
```

Publication is explicit, with no additional browser approval. The first release fixes that room's visibility; pass `--public` for each release of a public artifact. Continue editing the live draft, then publish another version. Older versions never change. Enrollment does not let a machine open or publish unrelated rooms, including rooms created by an earlier one-shot approval.

A fixed standalone upload has no watch URL and needs no publish step. Use `artifact logout` to revoke this machine's credential, or revoke it remotely under **Private → Devices**. This stops new builds, grant renewals and machine publications; existing one-hour room grants can still edit until they expire. CLI enrollment does not sign a browser in. A browser still needs the configured owner’s GitHub session for private files and live rooms. Public files and valid read-only share links remain independently accessible. Keep `~/.artifact-devices/` private. Processes running as your OS user can act as the machine. Never share the device credential, enrollment code or browser session with agents on other machines.

```sh
artifact state "$GRANT_FILE"
printf '%s' '{"find":"","replace":"<h1 id=title>Launch</h1>","target":"title"}' | artifact edit "$GRANT_FILE"
printf '%s' '{"target":"title","status":"Editing heading"}' | artifact presence "$GRANT_FILE"
```

Use one grant per agent. Each grants read/edit access to one draft for an hour and cannot publish. Store grant files only on a trusted device. They live under `~/.artifact-grants`; remove your run's directory when finished. POSIX files are owner-only; on Windows keep the user profile protected by OS ACLs. Sandboxes and remote devices do not share your filesystem. For an existing room on another device the owner can issue a separate token from its web UI and use the HTTP API; don't share the master token.

`artifact skill` prints the bundled instructions for inspection or manual installation in another harness. `artifact-build "brief"` starts two Pi subprocesses, streams private edits by default, and supports `--no-live`. `ARTIFACT_MODEL` optionally selects the Pi model. Only use `ARTIFACT_UPLOAD_TOKEN` for trusted automation pinned to your own origin: it bypasses per-build approval and also permits standalone uploads.
