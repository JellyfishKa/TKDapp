"""Check the native libraries and app bundle before publishing a pair of release APKs."""
import argparse
import hashlib
from pathlib import Path
from zipfile import ZipFile


def arm_libraries(apk):
    return {name for name in apk.namelist() if name.startswith("lib/arm64-v8a/") and name.endswith(".so")}


def digest(apk, name):
    with apk.open(name) as data:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: data.read(1024 * 1024), b""):
            checksum.update(chunk)
        return checksum.digest()


def verify(universal_path, arm_path):
    with ZipFile(universal_path) as universal, ZipFile(arm_path) as arm:
        expected = arm_libraries(universal)
        for required in ("libcrypto.so", "libexpo-modules-core.so", "libexpo-sqlite.so"):
            if "lib/arm64-v8a/" + required not in expected:
                raise ValueError(f"Universal APK is missing {required}")
        actual = arm_libraries(arm)
        if expected != actual:
            raise ValueError(f"ARM64 libraries differ. Missing {sorted(expected - actual)}, extra {sorted(actual - expected)}")
        if any(name.startswith("lib/") and name.endswith(".so") and name not in actual for name in arm.namelist()):
            raise ValueError("The ARM64 APK contains another architecture")
        for name in sorted(expected | {"assets/index.android.bundle"}):
            if digest(universal, name) != digest(arm, name):
                raise ValueError(f"Release artifacts differ at {name}")
        print(f"Verified {len(expected)} ARM64 libraries and the application bundle")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("universal", type=Path)
    parser.add_argument("arm64", type=Path)
    args = parser.parse_args()
    verify(args.universal, args.arm64)
