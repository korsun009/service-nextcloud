#!/usr/bin/env python3
# SPDX-FileCopyrightText: Nextcloud GmbH and Nextcloud contributors
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Exercise ordinary DAV and the Nextcloud Files queue on disposable QA paths."""
import argparse
import base64
import json
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import Request, urlopen


USER = "fileops-ext-qa"
MOUNTS = ["", "EXT-01 Local", "EXT-02-WebDAV-RW", "EXT-03-Garage",
          "EXT-04-SMB-RW", "EXT-05 SFTP", "EXT-05 SFTP Key", "EXT-06-Nextcloud",
          "EXT-07-FTP", "EXT-07-FTPS-via-Nextcloud", "EXT-08-Swift"]


class Fixture:
    def __init__(self, base, password, user=USER):
        self.base = base.rstrip("/")
        self.user = user
        self.dav = self.base + "/remote.php/dav/files/" + quote(user, safe="") + "/"
        self.ocs = self.base + "/ocs/v2.php/apps/files/api/v1/operation-batches"
        self.auth = "Basic " + base64.b64encode((user + ":" + password).encode()).decode()

    def request(self, method, url, expected, body=None, headers=None):
        req = Request(url, method=method, data=body, headers={
            "Authorization": self.auth, **(headers or {})})
        try:
            response = urlopen(req, timeout=90)
        except HTTPError as exc:
            response = exc
        with response:
            data = response.read()
            if response.status not in expected:
                raise RuntimeError(f"{method} {url} returned {response.status}, expected {expected}")
            return data

    def api(self, suffix="", payload=None):
        data = self.request("GET" if payload is None else "POST", self.ocs + suffix + "?format=json",
                            [200, 201, 202], None if payload is None else json.dumps(payload).encode(),
                            {"OCS-APIRequest": "true", "Content-Type": "application/json"})
        return json.loads(data)["ocs"]["data"]

    def operation(self, mode, action, source, target=None):
        if mode == "dav":
            headers = {"Destination": self.dav + quote(target), "Overwrite": "F"} if target else {}
            self.request(action.upper(), self.dav + quote(source), [201, 204], headers=headers)
            return
        root = "files/" + quote(self.user, safe="") + "/"
        entry = {"source": root + quote(source)}
        if target:
            entry["destination"] = root + quote(target)
        batch = self.api(payload={"requestId": str(uuid.uuid4()), "operation": action, "entries": [entry]})
        until = time.monotonic() + 180
        while batch["entries"][0]["status"] in ("queued", "running"):
            if time.monotonic() > until:
                raise TimeoutError("Still active: " + batch["id"])
            time.sleep(1)
            batch = self.api("/" + batch["id"])
        if batch["entries"][0]["status"] != "succeeded":
            raise RuntimeError(f"{action} {batch['id']}: {batch['entries'][0]}")

    def scenario(self, case, tree=False):
        source_mount, target_mount, mode = case
        name = "matrix-" + uuid.uuid4().hex
        src, dst = [(mount + "/" if mount else "") + name for mount in (source_mount, target_mount)]
        roots = []
        passed = []
        result = {"source": source_mount, "target": target_mount, "mode": mode,
                  "object": "directory" if tree else "file", "passed": passed}
        try:
            for path in dict.fromkeys((src, dst)):
                self.request("MKCOL", self.dav + quote(path), [201])
                roots.append(path)
            a, b = src + "/файл #%.txt", src + "/renamed.txt"
            c, d = dst + "/copy.txt", dst + "/moved.txt"
            data = os.urandom(193)
            contents = {"": data}
            if tree:
                # The child with its parent's name must not disappear during enumeration.
                for subset in ("", "/sub", "/sub/sub", "/empty"):
                    self.request("MKCOL", self.dav + quote(a + subset), [201])
                contents = {"/sub/sub/a #%.txt": data, "/sub/b.txt": b"second", "/zero.txt": b""}
            for suffix, payload in contents.items():
                self.request("PUT", self.dav + quote(a + suffix), [201], payload, {"If-None-Match": "*"})
            def content(path):
                for suffix, payload in contents.items():
                    if self.request("GET", self.dav + quote(path + suffix), [200]) != payload:
                        raise ValueError("Content mismatch at " + path + suffix)
                if tree:
                    self.request("PROPFIND", self.dav + quote(path + "/empty"), [207], headers={"Depth": "0"})
            def absent(path):
                self.request("PROPFIND", self.dav + quote(path), [404], headers={"Depth": "0"})
            self.operation(mode, "move", a, b)
            absent(a)
            content(b)
            passed.append("rename")
            self.operation(mode, "copy", b, c)
            content(c)
            content(b)
            passed.append("copy")
            self.operation(mode, "move", b, d)
            content(d)
            absent(b)
            passed.append("move")
            self.operation(mode, "delete", d)
            absent(d)
            passed.append("delete")
        except Exception as exc:
            result["error"] = str(exc)
        finally:
            for path in roots:
                try:
                    self.request("DELETE", self.dav + quote(path), [204, 404])
                except Exception as exc:
                    result.setdefault("cleanup_errors", []).append(str(exc))
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--user", default=USER, help="Account used exclusively for this test")
    parser.add_argument("--mode", choices=["dav", "server"], required=True)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--tree", action="store_true")
    parser.add_argument("--mount", help="Run the same-mount case for one configured test mount")
    parser.add_argument("--pair", nargs=2, action="append", metavar=("SOURCE", "TARGET"),
                        help="Test a specific mount pair; use an empty string for internal storage")
    args = parser.parse_args()
    if args.mount is not None and args.pair:
        parser.error("--mount and --pair select different test sets")
    fixture = Fixture(args.base, args.password_file.read_text().strip(), args.user)
    pairs = [(m, m) for m in MOUNTS] + [(a, b) for m in MOUNTS[1:] for a,b in [("",m),(m,"")]]
    for a,b in [("EXT-03-Garage","EXT-04-SMB-RW"),("EXT-02-WebDAV-RW","EXT-05 SFTP")]:
        pairs.extend([(a,b),(b,a)])
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        if args.mount is not None:
            pairs = [(args.mount, args.mount)]
        if args.pair:
            pairs = args.pair
        results = pool.map(lambda case: fixture.scenario(case, args.tree), [(a,b,args.mode) for a,b in pairs])
        failed = False
        for result in results:
            print(json.dumps(result, ensure_ascii=False), flush=True)
            failed |= "error" in result or "cleanup_errors" in result
    raise SystemExit(int(failed))
