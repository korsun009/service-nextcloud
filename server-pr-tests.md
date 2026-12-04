# Files operation queue verification

## Review candidate

The review candidate is `48c157fe1a3`, based on `9f28d1e4232`. The five-commit split through `81cb7e5411a` has the same Git tree as the initial candidate `fba9664a2f6`. The final commit updates one test expectation. The following checks were run against this source or the identical production files in the initial candidate:

| Check | Result |
| --- | --- |
| Git patch checks | The feature applied without unresolved paths. The combined diff passed `git diff --check`. The localization changes matched the supplied source patch. |
| PHP syntax | All 97 changed PHP files passed `php -l` on PHP 8.4. |
| Targeted PHPUnit | 13 tests and 96 assertions passed on PHP 8.4 with PHPUnit 12.5.45. This covered execution settings, queue runner results, and DAV queue negotiation. |
| Localization | 52 isolated assertions passed for the activity label, operation counts, and error messages. The check used the candidate source with English strings and a Russian translation fixture. |
| Frontend dependencies | `npm ci` completed and applied the checked-in patches for `@nextcloud/files` 4.1.1 and `@nextcloud/vue` 9.15.0. npm reported warnings about dependency peers and engines. |
| Vitest | All 26 changed suites passed, with 189 tests. The suites cover queue submission, activity, move and copy, undo and redo, uploads, and execution settings. The updated activity-row regression verifies the translated fallback and the absence of the raw error text. |
| Full Vite build | The Windows retry transformed 4,785 modules. Node.js exhausted the 3 GiB heap during chunk rendering. |
| Focused Vite with production output settings | All eight Files and Trashbin entry points transformed, totaling 2,885 modules. Node.js exhausted the 2.5 GiB heap during chunk rendering. |
| Focused Vite without source maps or minification | The first retry reached chunk rendering and exhausted the 3 GiB heap. The Windows license helper had a second drive-root recursion issue. |
| Focused Vite with both Windows fixes | The direct Vite command exited 0 in 14.38 seconds and built all eight Files and Trashbin entry points with source maps and minification disabled. It emitted 174 files, including 63 license sidecars. All eight entry scripts passed `node --check`. |
| Storage fixture helpers | `python -B -m unittest discover -s apps/files/tests/integration -p test_storage_matrix.py -v` passed all 3 tests. The tests cover journal completeness and retaining files when the operation result is uncertain or the fixture identity cannot be verified. |

The wider PHPUnit suite remains pending.

## Live candidate checks

A disposable Nextcloud 36.0.0 dev instance used the candidate source, its third-party dependency revision, SQLite, and the eight rebuilt Files and Trashbin assets. Other unchanged bundles came from the tracked upstream assets.

- Browser: opened Files from the app menu, enabled the beta operation display, selected a test file and renamed it with F2. The new name appeared, the prior selection cleared, and the operation appeared in the panel. WebDAV confirmed that the old path returned 404 and the new path had the original contents.
- WebDAV: the capability response advertised the queue while server execution was enabled. A legacy COPY returned its final result in the initiating request. An opt-in MOVE returned 202, the worker completed the job, and the old path no longer existed. The file contents at the destination matched the source.
- This run covers the two live paths above. Full production package generation and broader live acceptance of the candidate remain pending.

To select the changed Vitest suites from the candidate, use `git diff --name-only 9f28d1e4232 HEAD -- ':(glob)apps/**/*.spec.ts'` and pass those paths to `npm test -- --pool=vmThreads --maxWorkers=1`. The list contains 26 suites. The default fork pool stalled during worker startup on Windows. The first `threads` run across the list had 173 passing tests, one outdated assertion, and one suite that timed out during worker startup. An experiment with file isolation disabled caused mock state to leak between suites. The verification kept file isolation enabled. Use `npm run build` for the production frontend build.

The focused PHPUnit run used `FileOperationExecutionSettingsTest.php`, `FileOperationQueueRunnerTest.php`, and `DavFileOperationQueueTest.php` under `apps/files/tests/Service`. It ran with `--no-configuration --do-not-cache-result` and registered the candidate's Composer autoloaders for `3rdparty`, core, Files, and DAV. It used mocks without an installed Nextcloud instance or live storage mounts.

The upstream base and candidate both use `@nextcloud/vite-config` 2.5.4. On Windows, `findAppinfo()` can hang before compilation because resolving a drive root's parent returns the same root. During bundle generation, the REUSE license helper can recurse into the same drive root because Vite module paths use forward slashes while the current working directory uses backslashes. The local build check temporarily added drive-root guards and normalized the license helper's stop-path comparison. These adjustments are outside the patch under review.

The focused configuration imports the repository's Vite configuration and selects the `files-` and `files_trashbin-` inputs. It uses a fresh output directory and omits the repository-wide PWA and output-cleanup plugins. The direct invocation was `node node_modules/vite/bin/vite.js build --config .server-pr-vite-direct.config.mjs`, with both temporary guards applied and a 3 GiB heap limit. Both installed helper files were restored and their hashes verified after the run. The separate npm lifecycle attempt entered its POSIX `postbuild` hook after Vite emitted the assets, and Windows `cmd.exe` could not launch that hook. Full package generation remains pending.

## Review scope

The storage changes cover copy and move behavior, file identity, and mutation guards used by both the queue and ordinary requests. The queue relies on the Files view guards when verifying and completing a mutation. The UI consumes the Files APIs, and its dependency patches are included with the UI changes. The history has focused commits for storage, the queue and DAV, the UI, tests and documentation, and localization.

## Reproduce in a disposable instance

1. Sign in as an administrator. Open the account menu, choose Administration settings, and find the Files settings. Select server execution. Open Files from the app menu, open Files settings, and enable the activity panel’s automatic display.
2. Select test files and exercise rename, copy, move, and delete. Use the activity button to inspect the batch and individual results. Refresh or leave and reopen Files while a worker is processing a batch. Verify the server operation remains visible and the final paths and bytes are correct.
3. Use Ctrl+C, Ctrl+X, Ctrl+V, and F2 on the file list. Perform two changes, then use undo twice and redo twice. Check the resulting paths after each action. Confirm that editable fields retain native clipboard shortcuts.
4. Arrange a name collision and a source that changes after submission. Check each outcome and retry eligible entries. Verify that successful entries are not replayed and the changed object is retained. Verify from a separate account that operation history stays scoped to its owner.
5. Switch to client execution and repeat the supported actions. Issue ordinary MOVE, COPY, and DELETE against disposable files with a DAV client that does not send queue headers. Check that the responses report the final DAV result. With a participating client, negotiate the extension, persist a request ID, and repeat the request after an interrupted response. Verify that the client can recover the same outcome.
6. Upload a directory and a chunked file. Verify bytes on disk and check that a conditional upload preserves an existing destination when another client creates it before the final MOVE. Exercise the Files activity label with zero, one, and multiple pending items.
7. Test a read-only mount and a public share with a restricted permission set. Verify that forbidden operations leave their source and destination intact. See `apps/files/tests/integration/storage_matrix.md` for the supplied external-storage fixtures and commands.

## Earlier branch evidence

The earlier development branch built with Vite and recorded 187 passing Vitest tests. Its packaged PHP test run recorded 172 tests, 715 assertions, and 81 PHPUnit notices. The earlier localization check recorded 104 assertions across two source trees, including accessible names, count formatting, and safe fallbacks for unknown error messages.

The stable acceptance environment covered the Files app route, automatic activity display, undo and redo, partial failures, pagination, history clearing, account isolation, and ordinary and chunked DAV uploads. Separate PostgreSQL 18 checks covered an upgrade with a queued batch, simultaneous admission for the same object, and paginated retrieval of 28,011 entries. These results belong to the earlier development and stable branches. The review candidate still needs its own full run.
