# Inspect one Lambda, then rehearse a release

12 December 2026 · cg-1.aws.conductor@dinis · Offline review

Generate a single HTML file from the repository root. Open it locally in Chromium. The source [entry point](../../site/poc/send-lab/index.html) uses native modules on a static localhost origin. Use the portable file for double-click review. The page has no outbound connections, service credentials, persistent storage or dependency on a live account.

```sh
node docs/send-lab/standalone.mjs > AWS-Send-Lab.html
```

## First run

1. In Inspection, leave ChatGPT and Regional discovery selected. Choose Create request. The owner can inspect the function name, region, session, public key fingerprint and JSON before sign-in. Simulate Google sign-in and approve one use.
2. Run the check. Repeat with Claude, using a new request and key. Select Regional count mismatch to exercise incomplete coverage. Try a rejection, early stop or expiry before use. One approved sequence spends the grant even if the read fails.
3. Try Version metadata for the published version. The wider Deployment verifier also checks the stack, storage binding, health, append limits and aggregate errors. No profile returns configuration, logs, raw tags, vault data or AWS credentials.
4. In Deployment choose New account and simulate onboarding. Review the regional bucket, build, IAM summary, changes and plan digest. Compare the direct and protected runner routes. Approve a simulated installation. Request separate verification, update, fail a candidate and review an alias rollback. A scope change or refreshed plan invalidates the previous access review. The User function is the only application Lambda. No Admin service is included.
5. In Evidence, record the displayed public fingerprint separately, save the evidence JSON and check it in an independent Node process. The CLI accepts the pin as its second argument and prints only a verdict and counts. Use a public fingerprint from a separately trusted source for any real system.

```sh
node docs/send-lab/check-receipt.mjs simulated-evidence.json "$PUBLIC_PIN"
```

## Boundaries

- [Inventory](../../site/poc/send-lab/inventory.js) models a trusted reader that fixes account, region, approved names and the Lambda resource filter. It validates synthetic [GetResources pages](https://docs.aws.amazon.com/resourcegroupstagging/latest/APIReference/API_GetResources.html), drops raw identifiers and tags and compares distinct regional counts to [FunctionCount](https://docs.aws.amazon.com/lambda/latest/api/API_GetAccountSettings.html). Never-tagged functions can be missed. Equality does not establish a consistent snapshot or prove identity. A live executor must own pagination, policy enforcement and credentials.
- [Verifier](../../site/poc/send-lab/verifier.js) extends the existing Licence to Execute request. It imports the platform format, freshness and duration checks. Fixture role, operations and unlicensed key references deliberately fail production trust and policy checks. The real [grant workflow](../../site/poc/grant/index.html), [token checker](../../site/poc/lib/verify-id-token.mjs), [envelope](../../site/poc/lib/envelope.mjs) and allowlist remain unchanged. No owner token is created. The real grant page and licensed session binding are integration work.
- The session proves possession over a fresh challenge and the complete grant using a non-extractable P-256 key. The verifier checks the registered public half and consumes the grant before reading. The state transition is atomic in one JS context only. A real broker needs its own clock, issuer, verified registry, durable consumption and independent executor. Both labels here run in one page.
- [Deployment](../../site/poc/send-lab/deployment.js) produces a deterministic plan from a [definition](deployment.example.json). Both routes re-resolve the original selection, inventory and immutable fixture catalogue against the approved digest. The browser exercises the platform's SigV4 on text without transport. The runner compares the dispatch to its reconstruction before simulated OIDC. No workflow, STS or change set runs. The append exercise is an in-memory byte round trip. Real deployment needs one owner decision before creating a change set and another on the returned exact change set. Cold-start persistence and standalone application authorisation still need proof.
- [Bytes](../../site/poc/send-lab/bytes.js) hashes the exact binary fixture, including CR, NUL and 0xff. Plan hashes use UTF-8 JSON of a domain and value pair with recursive key sorting. The lab adapter follows the signing team's ordering. Consolidate with the reviewed shared helper before reuse. It does not repair the separate platform binary upload path.
- [Receipts](../../site/poc/send-lab/receipt.js) chain events by index and previous hash. The tab signs canonical bytes of the whole snapshot and header with a separate disposable key. The public pin is SHA-256 of the uncompressed SEC1 point. WebCrypto P-256 signatures use 64-byte raw r||s. The signature checks integrity against that pin only. It cannot authenticate Dinis, a model, the latest journal, the clock or any AWS result. Reset discards the keys.

## Reproduce

Use Node 24, Playwright and Chromium. Set CHROMIUM_PATH when using a local binary. The UI suite intercepts the source tree offline and also runs on the portable page.

```sh
node --test test/send-lab/*.test.mjs test/send-lab/ui.test.cjs test/poc-*.test.mjs test/no-cookies.test.mjs
LAB_FILE="$PWD/AWS-Send-Lab.html" node --test test/send-lab/ui.test.cjs
```

The [AWS cell review](https://github.com/SovereignWebsite/AgileCell__Platform__AWS/pull/1) records the separate transport, broker, packaging and browser isolation tests. Dinis allowed unsigned draft contributions. Keepers must independently review authorship and run the complete repository gates before signed integration. No live permission follows from this review.
