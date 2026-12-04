# Android background operations verification

The Android contribution is based on Nextcloud Android `master` at `34af7e1170`. The current local contribution head is `5c3a0454c8`.

## Current contribution

| Check | Result |
| --- | --- |
| `git diff --check 34af7e1170..HEAD` | Passed. |
| Localized resources | The three changed Android resources are the Files layout, drawer menu and default strings. |
| `DavOperationQueueTest` | Passed on `5c3a0454c8` in the app's Gradle test task. The XML report recorded 36 tests with zero failures, errors or skips. |
| `assembleGenericDebug` | Passed on `5c3a0454c8` with Gradle 9.9.3 and JDK 21. `apksigner` verified the APK's v2 signature. |
| Device and server integration | Installed the exact APK on a clean API 36 emulator. The app opened and reached the browser handoff for sign-in to the live candidate server. Granting access, file mutations, and physical-device acceptance remain pending for this build. |

```sh
./gradlew :app:testGenericDebugUnitTest --tests com.owncloud.android.operations.DavOperationQueueTest :app:assembleGenericDebug
```

The Windows run used `--no-configuration-cache -Pksp.incremental=false` because the Gradle cache and worktree were on different drive letters. The repository's dependency verification was enabled throughout.

The queue, monitor and test sources in the comparison fork tag `v35.1.1-fileops.6` (`410929cb67`) are byte-identical to their counterparts in the contribution. The source matches cover `DavOperationQueue.kt`, `FileOperationMonitor.kt` and `DavOperationQueueTest.kt`.

## Earlier fork acceptance

- The Generic Debug build `v35.1.1-fileops.5` (`9e2bd05396`) was exercised on a Samsung Galaxy S22 Ultra running Android 16. The device run covered both execution modes, two successive undo and redo operations with path and content checks, a partial copy result, a paged 28,011-entry synthetic batch and the trash preparation state with a delayed response.
- In the earlier fork verification, `DavOperationQueueTest` recorded 36 tests with zero failures, errors or skips.
- The optional `FileOperationQueueOnDeviceIT` procedure and manual routes are documented in the contribution's `doc/file-operation-queue.md`.
