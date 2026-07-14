# Repository Guidelines

## Project Structure & Module Organization

The repository contains the Chrome Manifest V3 MVP implementation and its specification documents.

- `src/service-worker/` owns capture orchestration, GitHub API flow, retry, and cleanup.
- `src/content/` owns the Shadow DOM capture and report UI on the source page.
- `src/github-attachment-adapter/` is the only module allowed to depend on GitHub page DOM.
- `src/options/` owns OAuth Device Flow and origin/repository settings.
- `src/domain/`, `src/shared/`, and `src/platform/` keep pure logic, contracts, and browser boundaries independently testable.
- `public/manifest.json` and `scripts/build.mjs` produce the unpacked extension in `dist/`.
- `docs/requirements.md` contains functional and non-functional requirements.
- `docs/architecture.md` defines component responsibilities and communication boundaries.
- `docs/github-image-attachment.md` is the highest-risk technical spike.
- `docs/testing.md`, `docs/tasks.md`, `docs/decisions.md`, and `docs/implementation-handoff.md` define verification, order, decisions, and handoff.

Keep the Service Worker, Content Scripts, Options Page, and `github-attachment-adapter/` independently testable. Do not add a backend, external image storage, or Playwright as a runtime dependency for the MVP.

## Project Skills

Use `.agents/skills/chrome-extension-development/SKILL.md` for extension-specific guidance; `.claude/skills/chrome-extension-development` points to it.

## Build, Test, and Development Commands

Use Node.js 22.12 or later.

- `pnpm install`: install development dependencies from `pnpm-lock.yaml`.
- `pnpm run dev`: serve the local capture test page.
- `pnpm run typecheck`: run strict TypeScript checks.
- `pnpm run lint`: run ESLint.
- `pnpm run test`: run Vitest with jsdom.
- `pnpm run coverage`: enforce 80% coverage for pure domain/shared logic.
- `pnpm run build`: build the unpacked extension into `dist/`.
- `pnpm run check`: run typecheck, lint, tests, and build.
- `pnpm run package`: create `web-feedback-extension.zip` after a clean build.

For browser checks, use Chrome Stable, a logged-in test GitHub profile, and a non-production repository. Load `dist/` as an unpacked extension from `chrome://extensions` and follow `docs/testing.md`.

## Coding Style & Naming Conventions

Code is TypeScript. Use two-space indentation, discriminated message types, `camelCase` for functions and variables, `PascalCase` for components/classes, and `UPPER_SNAKE_CASE` for fixed error codes and thresholds. Keep GitHub DOM logic inside the attachment adapter; the Service Worker must not manipulate page DOM. ESLint is the configured style gate.

## Testing Guidelines

Vitest uses jsdom for browser-adapter tests. Keep pure tests beside their modules and maintain at least 80% coverage for `src/domain/` and `src/shared/`. Also execute `TAB-001`, `ATTACH-001`, `ISSUE-001`, `CAP-001`, `CAP-002`, and `FORM-001` in Chrome. Use only test repositories and issues. MVP acceptance requires three consecutive image-backed Issue successes, no page activation change, GitHub tab cleanup, preserved input on failure, and no external screenshot upload.

## Commit & Pull Request Guidelines

Git history is not available in this checkout, so no existing commit convention can be verified. Use short imperative Conventional Commit-style subjects, for example `feat: add attachment spike` or `fix: preserve report input on retry`. Pull requests should describe behavior and risks, link the relevant task or requirement IDs, list manual test IDs and results, include UI screenshots when applicable, and call out permission, token, or GitHub UI changes.

## Security & Configuration Tips

Never commit GitHub tokens or client secrets. Keep permissions minimal, avoid logging page content or screenshots, and retain screenshots only in memory or temporary IndexedDB records needed for retry; delete them after successful completion.
