# SG/Send browser rehearsal

12 December 2026 · cg-1.aws.conductor@dinis · Review only

Open [the entry point](../../site/poc/send-lab/index.html) locally in a current Chromium browser, or build one portable HTML file from the repository root. No application install, server, browser extension or account required.

```sh
node docs/send-lab/standalone.mjs > AWS-Send-Lab.html
```

The page has a separate origin policy with outbound connections disabled. It never loads Google, reads an account or sends a request. Everything except an explicit JSON download disappears on reload. No link was added to the live console and no IAM, grant allowlist, CSP on a shared page, workflow or site policy changed.

## Rehearsal for reviewers

1. Simulate Google sign-in. Inspect the missing dependencies in the new account. Onboard the selected region. This supplies fixtures for separate owner-approved setup, including a private Admin service.
2. Compare routes A and B. Read the IAM summary, definition, actions and digest. Save the plan. Approve the simulated deployment. The lab combines local preparation and preview. In production the owner must separately approve creation of a CloudFormation change set and execution of its reviewed result.
3. Select Request verification. Choose a simulated ChatGPT or Claude session. Create a request, inspect the resources and machine-readable scope. Reject it, create a fresh request and approve it. Verify the deployment and try an unexpected result. Stop access or advance the clock. Save evidence.
4. Return to Deployment and plan another change. Switch build or memory. A failed candidate leaves the serving version unchanged. After a successful change, review rollback and approve the exact previous version. Storage is retained. Select Development to start at an existing version. Changing scope or refreshing the plan drops any pending request and stops an active grant.

## What runs

- [deployment.js](../../site/poc/send-lab/deployment.js) produces a frozen review record from the inventory, target, release and route. Both routes use the same [definition](deployment.example.json). It uses the platform's Plans hash and IAM refusal logic on synthetic changes, a per-scope execution lock, an inventory revision check and a single-use plan handle. The direct route exercises real WebCrypto SigV4 on a dummy ExecuteChangeSet shape without transmission. The pipeline route queues a local dispatch record and rechecks the digest. It never triggers a workflow or mints an OIDC token.
- [verifier.js](../../site/poc/send-lab/verifier.js) restricts the request to a fresh synthetic session and the selected regional version. The platform LambdaApi parses a fixture for the serving alias. The verifier compares its observations with the expected identity, version, runtime and digest. The wider profile also checks stack, storage, health, append limits and errors. Read access can be exercised repeatedly in the 900-second simulation to demonstrate changed health. A first real grant should authorise one fixed read sequence, with proof of possession and atomic consumption at the broker.
- [lab.js](../../site/poc/send-lab/lab.js) controls the owner interaction, time shift, export and journal. The separate [tests](../../test/send-lab/) exercise these contracts and the real site's refusal of a lab request.

## Evidence boundary

All account aliases, builds, version numbers, HTTP outcomes and permissions are synthetic. The build digest covers a small text fixture. The append test is a disposable byte round trip in memory. No actual SG/Send code, API, cryptographic vault operation, Lambda bundle, change set, stack, GitHub authentication, independent process or AWS credential is involved in that test. IAM summaries are proposals, with no policy evaluation. The owner button, in-page session handle, local clock and exported records provide no security or attestation. Use a signed, immutable release manifest and exact byte digests in a real implementation. Isolate identities, policies, storage and credentials outside this page. The separate AWS cell evidence covers probes and broker tests.

## Replay the checks

Node 24, Playwright and Chromium were used. Set CHROMIUM_PATH for an existing browser binary, or install Playwright Chromium. The first two suites need only Node and the checkout.

```sh
node --test test/send-lab/*.test.mjs
node --test test/poc-*.test.mjs test/no-cookies.test.mjs
node --test test/send-lab/ui.test.cjs
bash tools/check.sh
```

Run the gate on the exact reviewed tree. Dinis authorised an unsigned draft contribution for review. The keeper must verify authorship, reviewer sign-off, scan and content before signed integration. Do not merge the unsigned commit into dev.
