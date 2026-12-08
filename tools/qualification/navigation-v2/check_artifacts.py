"""Independent offline APK and data checks. No production dependencies."""
import argparse
import hashlib
import json
import math
import pathlib
import sqlite3
import struct
import zipfile

ABIS = {"armeabi-v7a": (1, 40), "arm64-v8a": (2, 183),
        "x86": (1, 3), "x86_64": (2, 62)}
PAGE = 16384
ELF_PAGE = {abi: (16384 if cls == 2 else 4096) for abi, (cls, _) in ABIS.items()}

def require(condition, message):
    if not condition:
        raise ValueError(message)

def sha(path):
    with open(path, "rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def elf(data, abi):
    require(len(data) >= 64 and data[:4] == b"\x7fELF", "not ELF")
    cls, machine = ABIS[abi]
    page = ELF_PAGE[abi]
    require(data[4] == cls and data[5] == 1, "ELF class/byte order mismatch")
    require(struct.unpack_from("<H", data, 18)[0] == machine, "ELF machine mismatch")
    if cls == 2:
        off = struct.unpack_from("<Q", data, 32)[0]
        size, count = struct.unpack_from("<HH", data, 54)
        fmt = "<IIQQQQQQ"
    else:
        off = struct.unpack_from("<I", data, 28)[0]
        size, count = struct.unpack_from("<HH", data, 42)
        fmt = "<IIIIIIII"
    require(count > 0 and size >= struct.calcsize(fmt) and
            off + count * size <= len(data), "invalid program header table")
    loads = []
    for i in range(count):
        fields = struct.unpack_from(fmt, data, off + i * size)
        if fields[0] != 1:
            continue
        if cls == 2:
            _, _, offset, addr, _, filesz, memsz, align = fields
        else:
            _, offset, addr, _, filesz, memsz, _, align = fields
        require(offset + filesz <= len(data) and filesz <= memsz, "invalid PT_LOAD extent")
        require(align >= page and align & (align - 1) == 0 and
                offset % align == addr % align, f"PT_LOAD not {page // 1024} KiB compatible: align={align} offset={offset} vaddr={addr}")
        loads.append(align)
    require(loads, "no PT_LOAD segments")
    return loads

def apk(path, expected_sha, required_libs):
    require(sha(path) == expected_sha, "APK SHA-256 mismatch")
    records, failures = [], []
    with zipfile.ZipFile(path) as archive, open(path, "rb") as raw:
        names = archive.namelist()
        require(len(names) == len(set(names)), "duplicate APK ZIP names")
        by_abi = {abi: set() for abi in ABIS}
        for item in archive.infolist():
            parts = item.filename.split("/")
            if len(parts) != 3 or parts[0] != "lib" or not parts[2].endswith(".so"):
                continue
            abi, name = parts[1:]
            require(abi in ABIS, "unexpected ABI " + abi)
            by_abi[abi].add(name)
            try:
                data = archive.read(item)
                alignments = elf(data, abi)
            except ValueError as exc:
                alignments = []
                failures.append({"path": item.filename, "reason": str(exc)})
            raw.seek(item.header_offset)
            header = raw.read(30)
            require(header[:4] == b"PK\x03\x04", "invalid ZIP local header")
            n, extra = struct.unpack_from("<HH", header, 26)
            offset = item.header_offset + 30 + n + extra
            if item.compress_type == zipfile.ZIP_STORED:
                if offset % PAGE != 0:
                    failures.append({"path": item.filename, "reason": "uncompressed ZIP offset not 16 KiB aligned"})
            records.append({"path": item.filename, "load_alignments": alignments,
                            "sha256": hashlib.sha256(archive.read(item)).hexdigest(),
                            "required_elf_alignment": ELF_PAGE[abi], "zip_offset": offset, "compressed": item.compress_type != zipfile.ZIP_STORED})
        for abi, libs in by_abi.items():
            if not libs:
                failures.append({"abi": abi, "reason": "missing ABI"})
            for missing in sorted(set(required_libs) - libs):
                failures.append({"abi": abi, "reason": "missing required library " + missing})
    return {"apk_sha256": expected_sha, "libraries": records,
            "failures": failures, "passed": not failures,
            "scope": "architecture-specific ELF (64-bit 16 KiB, 32-bit 4 KiB) and 16 KiB uncompressed ZIP alignment; not runtime page-size proof"}

def safe_file(root, name):
    relative = pathlib.PurePosixPath(name)
    require(not relative.is_absolute() and ".." not in relative.parts and
            "\\" not in name and relative.parts, "unsafe component path")
    candidate = root.joinpath(*relative.parts)
    require(candidate.resolve().is_relative_to(root.resolve()) and candidate.is_file(), "missing/escaping component")
    require(not any(root.joinpath(*relative.parts[:i]).is_symlink()
                    for i in range(1, len(relative.parts)+1)), "symlink component")
    return candidate

def pmtiles(path):
    with path.open("rb") as f:
        h = f.read(127)
    require(len(h) == 127 and h[:8] == b"PMTiles\x03", "not PMTiles v3")
    extents = struct.unpack_from("<8Q", h, 8)
    require(extents[0] >= 127 and extents[1] > 0 and extents[7] > 0, "missing tile directory/data")
    for offset, length in zip(extents[::2], extents[1::2]):
        require(offset + length <= path.stat().st_size, "PMTiles extent exceeds file")
    require(h[99] == 1, "not MVT tile type")
    require(h[100] <= h[101] <= 31, "invalid zoom range")
    return {"min_zoom": h[100], "max_zoom": h[101]}

def package(root, manifest, expected_sha):
    require(sha(manifest) == expected_sha, "trusted manifest SHA-256 mismatch")
    m = json.loads(manifest.read_text())
    require(m.get("region") == "victorian-high-country", "wrong regional fixture")
    require(m.get("source_pbf_sha256") ==
            "b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3",
            "not retained regional source")
    records, roles, paths = [], set(), set()
    for component in m["components"]:
        role, name = component["role"], component["path"]
        require(name not in paths, "duplicate component path")
        paths.add(name)
        roles.add(role)
        path = safe_file(root, name)
        require(path.stat().st_size == component["bytes"] > 0 and
                sha(path) == component["sha256"], "component identity mismatch: " + name)
        info = {}
        if role == "vector":
            info = pmtiles(path)
        elif role == "search":
            with sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True) as db:
                require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite quick_check failed")
                require(db.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0] > 0,
                        "empty search schema")
        records.append({"role": role, "path": name, "sha256": component["sha256"], **info})
    require({"vector", "search", "routing"} <= roles, "missing required package roles")
    return {"manifest_sha256": expected_sha, "components": records,
            "scope": "byte integrity and structural checks only; not activation, graph, search or render proof"}

def latency(samples, limit):
    require(len(samples) >= 30, "minimum 30 attempts")
    require(all(isinstance(x, (float, int)) and not isinstance(x, bool) and
                math.isfinite(x) and x >= 0 for x in samples), "missing/failed/nonfinite latency sample")
    p95 = sorted(samples)[math.ceil(.95 * len(samples)) - 1]
    return {"attempts": len(samples), "p95_ms": p95, "max_ms": max(samples),
            "limit_ms": limit, "passed": p95 <= limit}

def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="cmd", required=True)
    a = commands.add_parser("apk")
    a.add_argument("file", type=pathlib.Path)
    a.add_argument("sha256")
    a.add_argument("--require-lib", action="append", default=[], required=True)
    p = commands.add_parser("package")
    p.add_argument("root", type=pathlib.Path)
    p.add_argument("manifest", type=pathlib.Path)
    p.add_argument("sha256")
    l = commands.add_parser("latency")
    l.add_argument("file", type=pathlib.Path)
    l.add_argument("workload", choices=["search", "route", "reroute"])
    args = parser.parse_args()
    if args.cmd == "apk":
        result = apk(args.file, args.sha256, args.require_lib)
    elif args.cmd == "package":
        result = package(args.root, args.manifest, args.sha256)
    else:
        result = latency(json.loads(args.file.read_text()), 300 if args.workload == "search" else 5000)
    print(json.dumps(result, indent=2, allow_nan=False))
    if result.get("passed") is False:
        raise SystemExit(1)

if __name__ == "__main__":
    main()
