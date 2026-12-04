# Windows client queue verification

Desktop candidate `d532353d7` is based on `nextcloud/desktop:master` at `da1c7a720`. The functional diff and build inputs match the preceding candidate with the same Git tree. The commit message was updated to follow the repository convention.

| Check on Windows | Result |
|---|---|
| `QueuedDavMutationTest` | 28 passed |
| `SyncMoveTest` | 35 passed |
| `SyncDeleteTest` | 4 passed |
| Native GUI, MSVC and Qt | `nextcloud.exe` built successfully |

Build the mock VFS suffix plugin alongside the test executables. An initial run omitted that plugin and failed one case in `SyncMoveTest`. With it present, the rerun passed all three suites.

```powershell
cmake --build <build-dir> --target QueuedDavMutationTest SyncMoveTest SyncDeleteTest nextcloudsync_vfs_suffix
ctest --test-dir <build-dir> -R '^(QueuedDavMutation|SyncMove|SyncDelete)Test$' --output-on-failure
```

The tests cover synchronous fallback, negotiation, a dropped receipt, request recovery on restart, operation conflicts and the client journal. Exercise a local rename, move and delete against a server in each mode. Compare resulting content and server paths after a restart. The detailed integration guide is `doc/test-cases/integration/windows/queued-file-operations.md`.

The Windows Explorer and live server checks previously used fork releases 35.0.3.4 and 35.0.3.5. The exact candidate executable, required UI plugin, and Windows launcher were checked. The launcher blocks parallel startup with the installed client, and a separate standard user is prepared to isolate persisted settings. Interactive live acceptance of this upstream candidate is pending. The candidate uses the existing VFS sync path for move and delete. The unrelated CFAPI hydration fixes from the installation fork are outside this contribution.
