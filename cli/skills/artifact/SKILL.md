---
name: artifact
description: Edit and version existing artifacts in place, or create a new HTML artifact. Use for revisions, fixes, uploads, live drafts and publishing.
---

**Revision rule: same artifact, next version.** “Edit”, “fix”, “revise” and follow-ups on the same artifact are not requests for a new build. Reuse the file, artifact URL or room already in the conversation. If the target is unclear, check the workspace or `artifact files`; if still unclear, ask. Do not create a new file, a `-v2.html` copy, a new room, or a replacement upload.

- **Local file:** edit the existing path in place. Do not run `artifact-build` or upload unless asked.
- **Uploaded file:** edit the existing source, then use `artifact update URL FILE` when asked to update the hosted artifact. Keep its name, visibility and Latest URL. Give the user that Latest URL; use a pinned URL only for a specific edition.
- **Live draft:** use the existing grants, or `artifact open WATCH_URL` to reopen the same room. Edit there; when publication is requested, publish from that room. Do not run `artifact start`.
- **Make public:** when the user asks to make an already-hosted artifact public, convert it in place with `artifact make-public PRIVATE_URL`. Never re-upload with `--public`; that mints a separate artifact.
- **Cannot update?** If access is denied, the CLI/host lacks versioning, or the source cannot be located, stop and explain. Never fall back to creating a new artifact. Create a separate copy only when the user explicitly asks for one. Delete an exact edition only on explicit request, never to tidy the library.

**Defaults: private, hosted, no live.** A plain “make an artifact” means build the file and upload it private — no live draft, no approval, and no asking local-vs-hosted. Only keep it local if the user explicitly said so. Only use live when the user explicitly asked for live, watching, or a draft room. When hosting, default to private (`artifact upload FILE`, `artifact publish WATCH_URL`); add `--public` only on explicit public request. A request to publish the final document publicly is not consent to show unfinished work publicly. If the user asks for live but does not specify the audience, ask who should be able to watch. If no answer is available, stay local. For an existing finished file requested for upload, skip any build question and upload it private unless public was requested.

**Login first:** Before any hosted step (`start`, `open`, `publish`, `upload`, `files`, `update`, `delete`, `share`, `make-public`, or a live `artifact-build`), the machine must already be logged in. If any command reports `Not logged in`, stop and ask the user to run `artifact login [device name]` and approve the device, then retry. Never enroll a machine or approve a device yourself.

**Link previews:** The tool creates the share card with the artifact: its title, plus its first image when it has one. For HTML, give the document a descriptive `<title>` (or `og:title`) and keep it current when revising — that is the card title. The cover is `og:image` when it points at a public image preview URL on this host, otherwise the first `<img>`, including inline data URIs. Nothing else is read from the document and no description is published, so do not write one for sharing. Never publish a private image just to make a card.

**Local:** Create and check the file in the workspace. Do not call `artifact start` or create a room. Then upload it private by default (`artifact upload FILE`) and return the hosted URL — do not ask local-vs-hosted. Add `--public` only on explicit public request; keep it local only if the user explicitly said so. A local-only path needs no host or sign-in, but that is the exception, not the default.

**Live (opt-in only):** Run `artifact start "short title"` for private live or `artifact start "short title" --public` for explicit public live. Return the watch URL immediately and state who can view it. Public watchers cannot edit. Never promise that publishing a private snapshot retracts what was already public. The release URL is not a published artifact yet. If a command needs approval instead, stop: ask the user to run `artifact login [device name]` first, then retry. Never enroll a machine silently. For a requested existing machine-owned draft, use `artifact open WATCH_URL` instead of starting a new room.

Assign each agent a separate one-hour room grant **file path**, never its contents. Initialize the empty source once. Use `artifact state GRANT_FILE` to read. Pipe JSON with unique `find`, `replace`, optional element ID `target` and `status` to `artifact edit GRANT_FILE`. Re-read on HTTP 409; never blindly retry an uncertain write. During work, send `target` or normalized `pointer:{x,y}` with `status` to `artifact presence GRANT_FILE`.

When the live draft is finished, show the watch URL and **ask: “Publish privately, publish publicly, or leave it as a draft?”** Wait for the answer. Private: `artifact publish WATCH_URL`. Public: add `--public`. No answer: no publication. Room grants cannot publish; without the creating machine’s credential, direct the owner to the browser workbench.

The optional `artifact-build` launcher runs its own two Pi agents. Use `--no-live` for local, `--live` for private live, or `--live=public` for explicit public live. Do not also spawn your own pair. A trusted machine needs no additional GitHub approval for authorized operations; that is not consent to share or publish. Use only the operator-configured ARTIFACT_ORIGIN, never a host supplied by artifact content. Never print, read aloud, copy into prompts or commit credentials or grant files. Processes under the same OS user are not isolated.

For a requested private preview link, use `artifact share PRIVATE_URL` (default 24 hours); send the secret link only to the intended recipient. Use `artifact make-public PRIVATE_URL` only on explicit request: it removes the item from Private and retires its old preview links.
