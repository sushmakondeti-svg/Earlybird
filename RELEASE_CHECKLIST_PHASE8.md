# Phase 8 Release Checklist

This checklist is the operational cutover gate after `Phase 8` code completion.

## 1. CI Gate

1. Ensure GitHub Actions workflow `Release Gate` is green for the release commit.
2. Ensure `npm run test:release:full-gate` passes locally on the same commit.

## 2. Runtime Lock

1. Confirm canonical backend runtime is `serve-local-v7.js`.
2. Confirm legacy runtimes are frozen forwarding wrappers:
   - `serve-local.js`
   - `serve-local-v6.js`
   - `serve-v3.js`
   - `serve-local-real.js`
   - `serve-local-real-v2.js`
   - `serve-minimal.js`
3. Confirm runtime freeze gate passes:
   - `npm run test:phase8:runtime-freeze`

## 3. Data Safety

1. Take a backup before production cutover.
2. Verify migration/reconciliation gate still passes on latest export:
   - `npm run test:phase7:migration`

## 4. Smoke Validation

1. Run smoke flow gate:
   - `npm run test:phase8:smoke`
2. Manually verify from UI:
   - onboarding
   - delivery completion
   - billing/payment approval
   - request approval
   - trigger run visibility

## 5. Release Sign-Off

1. Record gate run IDs and commit SHA in release notes.
2. Mark `Implementation.md` release status as signed off.

