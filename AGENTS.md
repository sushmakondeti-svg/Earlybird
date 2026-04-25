# Repository Guidelines

## Project Structure & Module Organization
`backend/` is the main local runtime: `serve-local-v7.js` boots the app, `routes/` holds feature endpoints, and `services/` contains domain logic. `frontend/public/` contains static HTML, CSS, and browser JS grouped by page and shared helpers. `functions/` contains the Firebase deployment runtime. Use `scripts/` for operational utilities and migrations, `tests/` for executable Node test files, `docs/` for architecture and release notes, and `artifacts/` only for generated reports or probes.

## Build, Test, and Development Commands
Run `npm start` to launch the root server and `npm run dev` for development mode. Use `npm run check:phase4` for syntax validation of the core backend files. The main release gate is `npm run test:release:full-gate`; narrower gates include `npm run test:a1:gate`, `npm run test:phase8:release-gate`, and `npm run test:payment-confirmation-flow`. Firebase-specific work lives under `functions/`; install there with `cd functions && npm install` when changing the deployment runtime.

## Coding Style & Naming Conventions
This repo uses CommonJS (`require`, `module.exports`) and mostly 4-space indentation in server-side JS. Prefer small route modules named by feature, such as `backend/routes/billing-routes.js`, and service files with descriptive `*-service.js` names. Keep browser helpers in `frontend/public/js/` and page-specific code under `frontend/public/js/pages/`. There is no enforced ESLint or Prettier config in the repo, so match the surrounding file style exactly and keep comments minimal and purposeful.

## Testing Guidelines
Tests are plain Node scripts using `assert` and direct fixture setup; follow the existing `tests/test-*.js` naming pattern. Add focused tests near the affected area, and prefer deterministic SQLite-backed fixtures when touching billing, delivery, or import flows. Before opening a PR, run the smallest relevant script plus the nearest release gate.

## Commit & Pull Request Guidelines
Recent commits use short imperative subjects such as `Add post-deploy staging smoke and full-gate report` and `Restore backend from git, fix grid inline edit latency, add new route modules`. Keep commits scoped to one change set. PRs should include a concise summary, linked issue or task, commands run, and screenshots for UI changes under `frontend/public/`.

## Security & Configuration Tips
Do not commit production secrets from `.env`, service accounts, or live database snapshots. Treat `data/`, `artifacts/`, and temporary `tmp_*` files as local working state unless the change explicitly requires checked-in evidence.
