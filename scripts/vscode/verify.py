"""Verify the reviewed release inventory before allowing OIDC publication."""

import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile


EXTENSIONS = {
    "quascript": ("packages/build/vscode-quascript", "server/server.cjs"),
    "qua-native-authoring": ("packages/native/vscode", "dist/server.cjs"),
}


def checked_bytes(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch for {path.name}")
    return data


def verify(folder, version, digest, selection):
    if selection != "all" and selection not in EXTENSIONS:
        raise ValueError(f"Unknown extension {selection}")
    inventory = folder / f"quaengine-{version}-packages.json"
    release = json.loads(checked_bytes(inventory, digest))
    if release["release"] != version:
        raise ValueError("Release version mismatch")

    entries = release["vscode"]
    if sorted(item["id"] for item in entries) != sorted(f"quajs.{name}" for name in EXTENSIONS):
        raise ValueError("Expected exactly one entry per extension")

    matrix = []
    for item in entries:
        name = item["id"].split(".")[1]
        if selection not in ("all", name):
            continue
        directory, server = EXTENSIONS[name]
        source = json.loads((Path(directory) / "package.json").read_text())
        package_version = source["version"]
        archive = f"{name}-{package_version}.vsix"
        if (
            not re.fullmatch(r"\d+\.\d+\.\d+", package_version)
            or item["version"] != package_version
            or item["archive"] != archive
        ):
            raise ValueError(f"Unexpected archive or version for {name}")
        with ZipFile(BytesIO(checked_bytes(folder / archive, item["sha256"]))) as vsix:
            package = json.loads(vsix.read("extension/package.json"))
            xml = ET.fromstring(vsix.read("extension.vsixmanifest"))
            identity = xml.find("./{*}Metadata/{*}Identity")
            expected = ("quajs", name, package_version)
            for manifest in (source, package):
                if (manifest["publisher"], manifest["name"], manifest["version"]) != expected:
                    raise ValueError(f"Incorrect package identity for {archive}")
            keys = ("Publisher", "Id", "Version")
            if identity is None or tuple(identity.get(key) for key in keys) != expected:
                raise ValueError(f"Incorrect VSIX identity for {archive}")
            if package["main"] != "./dist/extension.cjs":
                raise ValueError(f"Unexpected extension entry point in {archive}")
            for filename in ("dist/extension.cjs", "dist/terminateProcess.sh", server, "LICENSE.txt"):
                if not vsix.getinfo(f"extension/{filename}").file_size:
                    raise ValueError(f"Empty {filename} in {archive}")
        print(f"Verified {item['id']} {package_version} {item['sha256']}", file=sys.stderr)
        matrix.append(dict(name=name, directory=directory, archive=archive, sha256=item["sha256"]))
    return matrix


if __name__ == "__main__":
    result = verify(Path(sys.argv[1]), *sys.argv[2:])
    print("extensions=" + json.dumps(result, separators=(",", ":")))
