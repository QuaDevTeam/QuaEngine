"""Build and stage the pinned Hermes bytecode compiler (hermesc) and lean VM archives."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform as host_platform
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request


NATIVE = Path(__file__).resolve().parents[1]
PIN = NATIVE / "crates/quajs_hermes/aot-hermes.json"

# (file, original, replacement). Raise the C API number in the pin's runtimeVersion with any
# change here, so that SDKs built without it are refused.
PATCHES = [
    # Hermes ignores the limit that JSI documents for drainMicrotasks. Game engine hosts run
    # JavaScript on the main thread and need it to spread promise jobs over several frames.
    (
        "include/hermes/VM/Runtime.h",
        "  ExecutionStatus drainJobs();\n",
        """  ///
  /// \\param maxJobs how many jobs to run at most. A negative number means no limit.
  ExecutionStatus drainJobs(int maxJobs = -1);

  bool hasPendingJobs() const {
    return !jobQueue_.empty();
  }
""",
    ),
    (
        "lib/VM/Runtime.cpp",
        "ExecutionStatus Runtime::drainJobs() {\n",
        "ExecutionStatus Runtime::drainJobs(int maxJobs) {\n",
    ),
    (
        "lib/VM/Runtime.cpp",
        "  while (!jobQueue_.empty()) {\n",
        "  for (int ran = 0; !jobQueue_.empty() && (maxJobs < 0 || ran < maxJobs); ran++) {\n",
    ),
    (
        "API/hermes/hermes.cpp",
        """    checkStatus(runtime_.drainJobs());
  }
  // \\c drainJobs is currently an unbounded execution, hence no exceptions
  // implies drained until TODO(T89426441): \\c maxMicrotasksHint is supported
  runtime_.clearKeptObjects();
  checkStatus(runtime_.cleanUpFinalizationCallbacks());
  return true;
""",
        """    checkStatus(runtime_.drainJobs(maxMicrotasksHint));
  }
  runtime_.clearKeptObjects();
  checkStatus(runtime_.cleanUpFinalizationCallbacks());
  return !runtime_.hasPendingJobs();
""",
    ),
]

COMMON_CMAKE_FLAGS = [
    "-DCMAKE_BUILD_TYPE=Release",
    "-DHERMESVM_ALLOW_JIT=0",
    "-DHERMES_ALLOW_BOOST_CONTEXT=0",
    "-DHERMES_ENABLE_DEBUGGER=OFF",
    "-DHERMES_ENABLE_TEST_SUITE=OFF",
    "-DHERMES_ENABLE_NAPI=OFF",
    "-DHERMES_ENABLE_INTL=OFF",
    "-DHERMES_ENABLE_CORE_EXTENSIONS=OFF",
    "-DHERMES_ENABLE_CONTRIB_EXTENSIONS=OFF",
    "-DHERMES_BUILD_SHARED_JSI=OFF",
    # Report a full JS heap to the shim as an error instead of aborting the game process.
    "-DHERMESVM_EXCEPTION_ON_OOM=ON",
    # Sort, format dates and change case with Hermes's own tables. The other backends ask the
    # OS, so results would depend on the device and its language. Android's also needs fbjni.
    "-DHERMES_UNICODE_LITE=ON",
]


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def default_host_target() -> str:
    machine = host_platform.machine().lower()
    arch = "aarch64" if machine in ("arm64", "aarch64") else "x86_64"
    if sys.platform == "darwin":
        return f"{arch}-apple-darwin"
    if sys.platform == "win32":
        return "x86_64-pc-windows-msvc"
    if sys.platform.startswith("linux"):
        return f"{arch}-unknown-linux-gnu"
    raise ValueError(f"Unsupported host OS for Hermes SDK build: {sys.platform}")


def resolve_android_ndk(ndk_arg: Path | None, version: str) -> Path:
    location = ndk_arg
    if location is None:
        for name in ("ANDROID_NDK_HOME", "ANDROID_NDK_ROOT", "ANDROID_NDK"):
            if os.environ.get(name):
                location = Path(os.environ[name])
                break
    if location is None:
        sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
        if sdk:
            location = Path(sdk) / "ndk" / version
    if location is None or not location.exists():
        raise ValueError(f"Set ANDROID_NDK_HOME or pass --ndk for Android NDK {version}")
    properties = (location / "source.properties").read_text(encoding="utf-8")
    if not re.search(rf"^Pkg\.Revision\s*=\s*{re.escape(version)}\s*$", properties, re.M):
        raise ValueError(f"Hermes Android build requires Android NDK {version}")
    return location


def cmake_generator_args() -> list[str]:
    if shutil.which("ninja"):
        return ["-G", "Ninja"]
    if sys.platform == "win32":
        return ["-G", "Visual Studio 17 2022", "-A", "x64"]
    return []


def target_cmake_flags(target: str, pin: dict, import_compilers: Path | None, ndk: Path | None) -> list[str]:
    flags = list(COMMON_CMAKE_FLAGS)
    if import_compilers is not None:
        flags.append(f"-DIMPORT_HOST_COMPILERS={import_compilers.as_posix()}")
        flags.append("-DHERMES_ENABLE_TOOLS=OFF")

    if target in ("aarch64-apple-darwin", "x86_64-apple-darwin"):
        if sys.platform != "darwin":
            raise ValueError(f"Target {target} requires a macOS build host.")
        arch = "arm64" if target.startswith("aarch64-") else "x86_64"
        flags.extend([
            "-DHERMES_APPLE_TARGET_PLATFORM=macosx",
            f"-DCMAKE_OSX_ARCHITECTURES={arch}",
            f"-DCMAKE_OSX_DEPLOYMENT_TARGET={pin['minMacosDeploymentTarget']}",
        ])
    elif target == "aarch64-apple-ios":
        if sys.platform != "darwin":
            raise ValueError("iOS target requires a macOS build host with Xcode.")
        flags.extend([
            "-DCMAKE_SYSTEM_NAME=iOS",
            "-DHERMES_APPLE_TARGET_PLATFORM=iphoneos",
            "-DCMAKE_OSX_ARCHITECTURES=arm64",
            f"-DCMAKE_OSX_DEPLOYMENT_TARGET={pin['minIosDeploymentTarget']}",
        ])
    elif target in ("aarch64-apple-ios-sim", "x86_64-apple-ios"):
        if sys.platform != "darwin":
            raise ValueError("iOS Simulator target requires a macOS build host with Xcode.")
        arch = "arm64" if target.startswith("aarch64-") else "x86_64"
        flags.extend([
            "-DCMAKE_SYSTEM_NAME=iOS",
            "-DHERMES_APPLE_TARGET_PLATFORM=iphonesimulator",
            f"-DCMAKE_OSX_ARCHITECTURES={arch}",
            f"-DCMAKE_OSX_DEPLOYMENT_TARGET={pin['minIosDeploymentTarget']}",
        ])
    elif target == "aarch64-linux-android":
        ndk_dir = resolve_android_ndk(ndk, pin["androidNdkVersion"])
        toolchain_file = ndk_dir / "build/cmake/android.toolchain.cmake"
        flags.extend([
            f"-DCMAKE_TOOLCHAIN_FILE={toolchain_file.as_posix()}",
            "-DANDROID_ABI=arm64-v8a",
            f"-DANDROID_PLATFORM=android-{pin['androidMinSdk']}",
            "-DHERMES_IS_MOBILE_BUILD=ON",
        ])
    elif target in ("x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu"):
        if not sys.platform.startswith("linux"):
            raise ValueError(f"Target {target} requires a Linux build host.")
    elif target == "x86_64-pc-windows-msvc":
        if sys.platform != "win32":
            raise ValueError("Target x86_64-pc-windows-msvc requires a Windows MSVC build host.")
    else:
        raise ValueError(f"Unsupported Hermes target: {target}")
    return flags


def apply_patches(src_dir: Path) -> None:
    for name, original, replacement in PATCHES:
        path = src_dir / name
        text = path.read_text(encoding="utf-8")
        if replacement in text:
            continue
        if text.count(original) != 1:
            raise ValueError(f"Hermes patch does not apply to {name}")
        path.write_text(text.replace(original, replacement), encoding="utf-8")


def find_built_file(build_dir: Path, names: tuple[str, ...]) -> Path:
    for name in names:
        matches = [p for p in build_dir.rglob(name) if p.is_file() and "CMakeFiles" not in p.parts]
        if matches:
            matches.sort(key=lambda item: len(item.parts))
            return matches[0]
    raise FileNotFoundError(f"Expected one of {names} under {build_dir}")


def copy_tree_headers(src_dir: Path, dst_dir: Path) -> None:
    if dst_dir.exists():
        shutil.rmtree(dst_dir)
    for header in src_dir.rglob("*"):
        if header.is_file() and header.suffix in (".h", ".hpp", ".def", ".inc"):
            rel = header.relative_to(src_dir)
            out = dst_dir / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(header, out)


def verify_hbc_version(hermesc_bin: Path, expected: int) -> None:
    output = subprocess.check_output([str(hermesc_bin), "--version"], text=True)
    match = re.search(r"HBC bytecode version:\s*(\d+)", output)
    if not match or int(match.group(1)) != expected:
        raise ValueError(f"Expected HBC bytecode version {expected}, got output:\n{output}")


def manifest_is_valid(sdk_dir: Path, pin: dict, requested_targets: list[str]) -> bool:
    manifest_path = sdk_dir / "sdk-manifest.json"
    if not manifest_path.is_file():
        return False
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return False
    for field in ("commit", "sourceArchiveSha256", "runtimeVersion", "hbcVersion"):
        if manifest.get(field) != pin[field]:
            return False
    exe_ext = ".exe" if sys.platform == "win32" else ""
    hermesc = sdk_dir / "bin" / f"hermesc{exe_ext}"
    if not hermesc.is_file() or sha256(hermesc) != manifest.get("hermescSha256"):
        return False
    targets_record = manifest.get("targets", {})
    for target in requested_targets:
        entry = targets_record.get(target)
        if not isinstance(entry, dict):
            return False
        for rel_key, hash_key in (
            ("vmArchive", "vmArchiveSha256"),
            ("jsiArchive", "jsiArchiveSha256"),
            ("configHeader", "configHeaderSha256"),
        ):
            rel = entry.get(rel_key)
            if not rel:
                return False
            candidate = sdk_dir / rel
            if not candidate.is_file() or sha256(candidate) != entry.get(hash_key):
                return False
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="QUA_HERMES_AOT_SDK_DIR")
    parser.add_argument("--archive", type=Path, help="Use a pre-downloaded Hermes source archive")
    parser.add_argument("--work-dir", type=Path, help="Persistent build cache directory (defaults to <destination>/.build-cache)")
    parser.add_argument("--ndk", type=Path, help="Pinned Android NDK directory when building aarch64-linux-android")
    parser.add_argument(
        "--targets",
        nargs="+",
        help="Target triples to stage (defaults to host target; on macOS add aarch64-apple-ios / aarch64-apple-ios-sim as needed)",
    )
    args = parser.parse_args()

    pin = json.loads(PIN.read_text(encoding="utf-8"))
    host_target = default_host_target()
    requested_targets = list(dict.fromkeys(args.targets or [host_target]))
    for target in requested_targets:
        if target not in pin["supportedTargets"]:
            raise ValueError(f"Unsupported target {target}; allowed: {pin['supportedTargets']}")

    sdk_dir = args.destination.resolve()
    if manifest_is_valid(sdk_dir, pin, requested_targets):
        print(sdk_dir)
        return

    sdk_dir.mkdir(parents=True, exist_ok=True)
    work_dir = (args.work_dir or (sdk_dir / ".build-cache")).resolve()
    work_dir.mkdir(parents=True, exist_ok=True)

    archive_path = args.archive.resolve() if args.archive else work_dir / f"hermes-{pin['commit']}.tar.gz"
    if not archive_path.is_file():
        urllib.request.urlretrieve(pin["sourceArchiveUrl"], archive_path)
    if sha256(archive_path) != pin["sourceArchiveSha256"]:
        raise ValueError(f"Hermes source archive SHA-256 mismatch for {archive_path}")

    src_dir = work_dir / f"src-{pin['commit'][:12]}"
    marker = src_dir / ".extracted-ok"
    if not marker.is_file():
        if src_dir.exists():
            shutil.rmtree(src_dir)
        src_dir.mkdir(parents=True, exist_ok=True)
        with tarfile.open(archive_path, "r:gz") as tar:
            for member in tar.getmembers():
                parts = Path(member.name).parts
                if len(parts) <= 1:
                    continue
                rel = Path(*parts[1:])
                if rel.is_absolute() or ".." in rel.parts:
                    raise ValueError(f"Unsafe archive path: {member.name}")
                dest = src_dir / rel
                if member.isdir():
                    dest.mkdir(parents=True, exist_ok=True)
                elif member.isfile():
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    with tar.extractfile(member) as reader, dest.open("wb") as writer:
                        shutil.copyfileobj(reader, writer)
        marker.write_text(pin["commit"], encoding="utf-8")
    apply_patches(src_dir)

    gen_args = cmake_generator_args()
    host_build_dir = work_dir / f"build-host-{host_target}"
    # Hermes compiles its own internal unit with shermes, including for cross builds,
    # so the host build provides it. Only hermesc is staged for QuaEngine.
    host_targets = ["shermes", "hermesc"]
    if host_target in requested_targets:
        host_targets.extend(["hermesvmlean_a", "jsi"])

    subprocess.run(
        [
            "cmake",
            "-S",
            str(src_dir),
            "-B",
            str(host_build_dir),
            *gen_args,
            *target_cmake_flags(host_target, pin, None, args.ndk),
        ],
        check=True,
    )
    subprocess.run(
        ["cmake", "--build", str(host_build_dir), "--config", "Release", "--target", *host_targets],
        check=True,
    )

    exe_ext = ".exe" if sys.platform == "win32" else ""
    hermesc_built = find_built_file(host_build_dir, (f"hermesc{exe_ext}",))
    verify_hbc_version(hermesc_built, int(pin["hbcVersion"]))

    bin_dir = sdk_dir / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    staged_hermesc = bin_dir / f"hermesc{exe_ext}"
    (bin_dir / f"shermes{exe_ext}").unlink(missing_ok=True)
    shutil.copy2(hermesc_built, staged_hermesc)

    include_root = sdk_dir / "include"
    copy_tree_headers(src_dir / "include", include_root / "hermes-internal")
    copy_tree_headers(src_dir / "public", include_root / "public")
    copy_tree_headers(src_dir / "API/hermes", include_root / "api/hermes")
    copy_tree_headers(src_dir / "API/jsi/jsi", include_root / "jsi/jsi")

    manifest_path = sdk_dir / "sdk-manifest.json"
    existing_targets: dict = {}
    if manifest_path.is_file():
        try:
            prev = json.loads(manifest_path.read_text(encoding="utf-8"))
            if prev.get("runtimeVersion") == pin["runtimeVersion"]:
                existing_targets = prev.get("targets", {})
        except Exception:
            existing_targets = {}

    import_cmake = host_build_dir / "ImportHostCompilers.cmake"
    is_msvc = sys.platform == "win32"
    vm_names = ("hermesvmlean_a.lib", "libhermesvmlean_a.a") if is_msvc else ("libhermesvmlean_a.a",)
    jsi_names = ("jsi.lib", "libjsi.a") if is_msvc else ("libjsi.a",)

    for target in requested_targets:
        if target == host_target:
            t_build_dir = host_build_dir
        else:
            t_build_dir = work_dir / f"build-{target}"
            subprocess.run(
                [
                    "cmake",
                    "-S",
                    str(src_dir),
                    "-B",
                    str(t_build_dir),
                    *gen_args,
                    *target_cmake_flags(target, pin, import_cmake, args.ndk),
                ],
                check=True,
            )
            subprocess.run(
                ["cmake", "--build", str(t_build_dir), "--config", "Release", "--target", "hermesvmlean_a", "jsi"],
                check=True,
            )

        vm_archive = find_built_file(t_build_dir, vm_names)
        jsi_archive = find_built_file(t_build_dir, jsi_names)
        cfg_header = find_built_file(t_build_dir, ("libhermesvm-config.h",))

        target_dir = sdk_dir / "lib" / target
        (target_dir / "config").mkdir(parents=True, exist_ok=True)
        staged_vm = target_dir / vm_archive.name
        staged_jsi = target_dir / jsi_archive.name
        staged_cfg = target_dir / "config" / "libhermesvm-config.h"
        shutil.copy2(vm_archive, staged_vm)
        shutil.copy2(jsi_archive, staged_jsi)
        shutil.copy2(cfg_header, staged_cfg)

        existing_targets[target] = {
            "vmArchive": staged_vm.relative_to(sdk_dir).as_posix(),
            "vmArchiveSha256": sha256(staged_vm),
            "jsiArchive": staged_jsi.relative_to(sdk_dir).as_posix(),
            "jsiArchiveSha256": sha256(staged_jsi),
            "configHeader": staged_cfg.relative_to(sdk_dir).as_posix(),
            "configHeaderSha256": sha256(staged_cfg),
        }

    manifest = {
        "schemaVersion": 1,
        "commit": pin["commit"],
        "releaseVersion": pin["releaseVersion"],
        "hbcVersion": pin["hbcVersion"],
        "runtimeVersion": pin["runtimeVersion"],
        "sourceArchiveSha256": pin["sourceArchiveSha256"],
        "hostTarget": host_target,
        "hermescSha256": sha256(staged_hermesc),
        "targets": existing_targets,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(sdk_dir)


if __name__ == "__main__":
    main()
