# File operation integration checks

Run `storage_matrix.py` against a disposable account on a Nextcloud instance with the external mounts to be tested. The script creates unique folders, writes test data, then verifies each result over DAV. It checks both the saved bytes and the disappearance of old paths. It removes its own test folders at the end of each case. Errors during cleanup also fail the run.

Use the execution setting in Files administration to enable server execution before testing the queue. The `server` mode submits an operation batch and waits for each terminal result. The `dav` mode uses synchronous MOVE, COPY and DELETE. Each scenario exercises rename, copy, move and delete. Use `--tree` to include multiple children, a repeated directory name, an empty directory, a zero-byte file and names with Unicode, spaces, `#` and `%`.

For example, to check a move from internal storage to an S3-compatible mount and the reverse direction, run each mode with and without `--tree`:

```sh
python3 storage_matrix.py --base https://cloud.example.org --user qa-files \
  --password-file /run/secrets/qa-app-password --mode server --tree \
  --pair "" "Lab S3" --pair "Lab S3" ""
```

Set `--workers 1` for a sequential run and `--mount "Lab S3"` for a same-mount run. The default pairs use the mount names declared at the top of the script. Keep the per-case JSON output with the server commit, enabled settings and storage configuration. Web UI navigation, keyboard selection, native clients, trash retention, read-only permissions and interrupted transfers require their own checks.
