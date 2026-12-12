# Nextcloud Server file operations verification

The contributor confirmed personal validation of these scenarios on a running Nextcloud instance with the integrated fixes applied. The automated results below identify the revision and the test environment.

## Files breadcrumb overflow

The upstream candidate at `6117503744382658021f838de0c5a12f51e25f92` carries the same changes as the signed integration commit. Its base is `46d27f61ef28b3eb1e5c3e834136cfe09e924f67`.

- A Chromium fixture compiled the actual CSS and menu positioning method on both revisions. At viewport widths of 1,024 and 1,760 CSS pixels, the old rule shifted the breadcrumb menu 30 pixels left and 148 pixels down after a context click. The candidate kept the breadcrumb menu at its initial position. Row and selection action menus still followed the pointer and retained their positions while closing.
- Playwright collected five [Files context menu scenarios](https://github.com/korsun009/service-nextcloud/blob/6117503744382658021f838de0c5a12f51e25f92/tests/playwright/e2e/files/files-context-menu.spec.ts). This run collected the suite only. The browser geometry check used a small test page.
- In the live scenario, open Files and enter a deep path until the breadcrumbs collapse. Open the overflow, close it, right-click a file, and reopen the overflow. The menu should stay at its button and clicking a hidden ancestor should navigate to it.

## ObjectStore recovery

On the standalone upstream candidate based on `46d27f61ef28b3eb1e5c3e834136cfe09e924f67`, PHP 8.4.28 and PHPUnit 11.5.58 passed 10 tests and 110 assertions. Syntax checks passed for the implementation and regression test. The tests use local object-store fixtures.

- Incomplete source deletion after a full copy leaves a readable recovery tree, including nested empty directories. An occupied destination and surviving source paths are preserved.
- An unsuccessful recovery leaves the temporary objects available for diagnosis. A completed move retains the original file IDs.
- To repeat the regression, inject a failure on the second source deletion and compare the source and recovery paths and the contents of the retained copy.

## Mixed trash cleanup

The standalone change was applied without changing its patch to the base of [the queue proposal](https://github.com/nextcloud/server/pull/67780). That base supplies the snapshot controller and the activity UI.

- The integrated branch passed 75 PHPUnit tests and 41 Vitest tests. The mixed-trash cases ensure the server accepts no partial snapshot, the browser sends one DAV cleanup request after an explicit rejection, and no fallback runs after acceptance or an unknown outcome.
- Exercise the Files trash view with a test account containing entries from the legacy backend and a second backend. The whole cleanup should use ordinary WebDAV. A legacy-only trash should stay on the snapshot path.

## Queued replacement

The standalone change was applied without changing its patch to the base of [the queue proposal](https://github.com/nextcloud/server/pull/67780). That base supplies the executor and the negotiated DAV route.

- The integrated PHP and browser tests cover refusing an occupied destination before mutation, handling an older queued replacement, requiring transactional locking, and leaving ordinary DAV request handling available.
- Move to an occupied path in server queue mode and verify that both files keep their contents. Move to a free path and verify success. Repeat with an ordinary DAV client on disposable files.
