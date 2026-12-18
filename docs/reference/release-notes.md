# Release Notes

> **Applies to:** this edition's `RELEASE_NOTES.md` · moved here from `AGENTS.md` 2026-12-16

How `RELEASE_NOTES.md` is written. Read it before adding a line for a user-visible change or
rotating the file for a release.

## Editing an active entry

RELEASE_NOTES.md keeps one active entry per release. At each close, grep it for the surface you changed and correct earlier bullets in place before adding new ones.

## Template

The file's normal end-state is a **single active release entry** with all of these elements:

1. `# 🚀 QManager RM520N BETA vX.X.X` heading
2. **One-line summary paragraph** (rewritten each release to hook on the headline change)
3. OTA blockquote, verbatim: `> One-click OTA from **System Settings → Software Update** if you're on v0.1.5 or newer.` (the v0.1.5 anchor is fixed)
4. `## ✨ New Features` / `## 🛠️ Improvements` / `## 🐛 Fixes` (any subset)
5. `## 📥 Installation` with `### Upgrading from vX.X.X` (only the version number rotates) and `### Fresh Install` (curl + wget blocks verbatim)
6. `## 💙 Thank You!`: GitHub Issues link, support links, and the `**License:** MIT + Commons Clause` line, all verbatim

## Tone

Each bullet: bold plain-English lead → one short sentence of user-visible behavior (say where
in the UI) → optional compressed technical parenthetical for power users. About 1–2 sentences
per entry; 3 only for a migration note. No post-mortem paragraphs; that register belongs in
`docs/`, not release notes.
