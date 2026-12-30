import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from verify import EXTENSIONS, verify


class VerifyRelease(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.entries = [self.archive(name) for name in EXTENSIONS]

    def archive(self, name, publisher="quajs", xml_name=None, server_code="server"):
        directory, server = EXTENSIONS[name]
        package = json.loads((Path(directory) / "package.json").read_text())
        version = package["version"]
        package["publisher"] = publisher
        path = self.root / f"{name}-{version}.vsix"
        with ZipFile(path, "w") as vsix:
            vsix.writestr("extension/package.json", json.dumps(package))
            vsix.writestr("extension.vsixmanifest", (
                '<PackageManifest xmlns="urn:test"><Metadata>'
                f'<Identity Publisher="quajs" Id="{xml_name or name}" Version="{version}"/>'
                '</Metadata></PackageManifest>'
            ))
            for file in ("dist/extension.cjs", "dist/terminateProcess.sh", "LICENSE.txt"):
                vsix.writestr(f"extension/{file}", "fixture")
            vsix.writestr(f"extension/{server}", server_code)
        return dict(id=f"quajs.{name}", version=version, archive=path.name,
                    sha256=hashlib.sha256(path.read_bytes()).hexdigest())

    def check(self, selection="all", digest=None):
        inventory = json.dumps(dict(release="1.0.0", vscode=self.entries)).encode()
        (self.root / "quaengine-1.0.0-packages.json").write_bytes(inventory)
        return verify(self.root, "1.0.0", digest or hashlib.sha256(inventory).hexdigest(), selection)

    def test_all_and_single_extension(self):
        self.assertEqual([row["name"] for row in self.check()], list(EXTENSIONS))
        for name in EXTENSIONS:
            self.assertEqual([row["name"] for row in self.check(name)], [name])
        with self.assertRaisesRegex(ValueError, "Unknown extension"):
            self.check("unrelated")

    def test_changed_downloads(self):
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for quaengine"):
            self.check(digest="0" * 64)
        (self.root / self.entries[0]["archive"]).write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch for quascript"):
            self.check()

    def test_wrong_identity_or_empty_bundle_with_valid_hash(self):
        for kwargs, reason in [
            (dict(publisher="other"), "package identity"),
            (dict(xml_name="other"), "VSIX identity"),
            (dict(server_code=""), "Empty"),
        ]:
            with self.subTest(reason), self.assertRaisesRegex(ValueError, reason):
                self.entries[0] = self.archive("quascript", **kwargs)
                self.check()

    def test_duplicate_or_misdirected_entries(self):
        self.entries[0]["archive"] = "../unexpected.vsix"
        with self.assertRaisesRegex(ValueError, "Unexpected archive"):
            self.check()
        self.entries[0] = self.entries[1]
        with self.assertRaisesRegex(ValueError, "exactly one"):
            self.check()
