"""Build a Windows x64 Marketplace VSIX using only the reviewed files."""
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from xml.etree import ElementTree

root = Path(__file__).resolve().parent
manifest = json.loads((root / "package.json").read_text("utf-8"))
out = root / "marketplace"
out.mkdir(exist_ok=True)
name = f"{manifest['name']}-{manifest['version']}-win32-x64.vsix"
files = ["package.json", *manifest["files"]]
npx = shutil.which("npx.cmd") or shutil.which("npx")
if not npx:
    raise SystemExit("Install Node.js 22+ with npm first.")
env = dict(os.environ, NODE_TLS_REJECT_UNAUTHORIZED="1", npm_config_strict_ssl="true",
           npm_config_ignore_scripts="true", npm_config_audit="false", npm_config_fund="false")
for key in ("VSCE_PAT", "AZURE_DEVOPS_EXT_PAT", "NODE_OPTIONS"):
    env.pop(key, None)
with TemporaryDirectory(prefix="switchboard-build-") as tmp:
    stage = Path(tmp)
    for f in files:
        src = (root / f).resolve()
        if not src.is_relative_to(root) or not src.is_file() or Path(f).is_absolute() or ".." in Path(f).parts:
            raise ValueError(f"Unexpected package path {f}")
        (stage / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, stage / f)
    subprocess.run([npx, "--yes", "--ignore-scripts", "--package=@vscode/vsce@4.1.1", "--",
                    "vsce", "package", "--target", "win32-x64", "--no-dependencies",
                    "--allow-star-activation", "--githubBranch", "main", "--out", "build.vsix"],
                   cwd=stage, env=env, check=True)
    bundle = stage / "build.vsix"
    with ZipFile(bundle) as z:
        expected = {"extension/" + f.lower() for f in files} | {"extension.vsixmanifest", "[content_types].xml"}
        expected.remove("extension/license")
        expected.add("extension/license.txt")
        if z.read("extension/LICENSE.txt") != (stage / "LICENSE").read_bytes():
            raise ValueError("Packaged license text changed")
        actual = [n.lower() for n in z.namelist()]
        if set(actual) != expected or len(actual) != len(expected) or z.testzip():
            raise ValueError(f"Unexpected VSIX entries {set(actual) ^ expected}")
        ident = ElementTree.fromstring(z.read("extension.vsixmanifest")).find(".//{*}Identity")
        if (ident.get("Publisher"), ident.get("Id"), ident.get("Version"), ident.get("TargetPlatform")) != (
                manifest["publisher"], manifest["name"], manifest["version"], "win32-x64"):
            raise ValueError("Unexpected Marketplace identity")
    shutil.copyfile(bundle, out / name)
print(out / name)
