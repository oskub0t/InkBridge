# Design skills for Claude Code

Third-party skills vendored here so every Claude Code session in this repo can use them. Copied unmodified from upstream.

| Skill | Upstream | Commit | License |
|---|---|---|---|
| `impeccable/` (and `../agents/impeccable-*.md`) | https://github.com/pbakaus/impeccable (`.claude/` folder) | `476a2f7` (2026-12-16) | Apache-2.0, see `impeccable/LICENSE` and `impeccable/NOTICE.md` |
| `beautify-github-readme/` | https://github.com/oil-oil/beautify-github-readme (`skills/beautify-github-readme/`) | `ef7d9da` (2026-12-05) | MIT, see `beautify-github-readme/LICENSE` (copied from the upstream root) |

Usage: `/impeccable critique the pairing flow`, `/impeccable polish pad.html`, `/beautify-github-readme`.

## What was left out

- **beautify-github-readme:** only the skill folder and its licence. The upstream's own README, showcase and example images (about 6 MB) are not copied. `agents/openai.yaml` is upstream's Codex metadata, kept unmodified and unused by Claude Code.
- **No hooks (Impeccable).** Upstream Impeccable offers a `settings.json` that runs its detector after every edit and at session end. It is not installed here. Add it from upstream if you want it.
- **No engine binary.** Impeccable's `scripts/impeccable` launcher downloads a native engine from the project's GitHub releases on first use. The download is checked against `scripts/engine-checksums.txt` and cached in `~/.impeccable/bin/`. Nothing binary is committed here.

## Updating

Copy the same folders again from a newer upstream commit, then update the table above.
