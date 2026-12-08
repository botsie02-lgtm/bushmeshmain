import json
import pathlib
import sqlite3
import struct
import tempfile
import unittest
from check_artifacts import elf, latency, package, pmtiles, safe_file, sha

def elf64(align=16384, machine=183):
    data = bytearray(120)
    data[:6] = b"\x7fELF\x02\x01"
    struct.pack_into("<H", data, 18, machine)
    struct.pack_into("<Q", data, 32, 64)
    struct.pack_into("<HH", data, 54, 56, 1)
    struct.pack_into("<IIQQQQQQ", data, 64, 1, 5, 0, 0, 0, 120, 120, align)
    return bytes(data)

class QualificationTools(unittest.TestCase):
    def test_native_align(self):
        self.assertEqual(elf(elf64(), "arm64-v8a"), [16384])
        for data in [elf64(4096), elf64(machine=62), elf64()[:90], b"bad"]:
            with self.assertRaises(ValueError):
                elf(data, "arm64-v8a")

    def test_32_bit_policy(self):
        for abi, machine in [("armeabi-v7a", 40), ("x86", 3)]:
            data = bytearray(84)
            data[:6] = b"\x7fELF\x01\x01"
            struct.pack_into("<H", data, 18, machine)
            struct.pack_into("<I", data, 28, 52)
            struct.pack_into("<HH", data, 42, 32, 1)
            struct.pack_into("<IIIIIIII", data, 52, 1, 0, 0, 0, 84, 84, 5, 4096)
            self.assertEqual(elf(data, abi), [4096])
            for align in [0, 2048, 4097]:
                struct.pack_into("<I", data, 80, align)
                with self.assertRaises(ValueError):
                    elf(data, abi)
            struct.pack_into("<I", data, 80, 4096)
            struct.pack_into("<I", data, 56, 1)
            with self.assertRaises(ValueError):
                elf(data, abi)

    def test_latency(self):
        self.assertTrue(latency([300]*30, 300)["passed"])
        self.assertFalse(latency([301]*30, 300)["passed"])
        self.assertEqual(latency(list(range(30)), 300)["p95_ms"], 28)
        for bad in [[0]*29, [0]*29+[None], [0]*29+[float("nan")], [0]*29+[-1]]:
            with self.assertRaises(ValueError):
                latency(bad, 300)

    def test_package_integrity_and_traversal(self):
        with tempfile.TemporaryDirectory() as t:
            root = pathlib.Path(t)
            vector = root/"map.pmtiles"
            h = bytearray(129)
            h[:8] = b"PMTiles\x03"
            struct.pack_into("<8Q", h, 8, 127, 1, 128, 0, 128, 0, 128, 1)
            h[99:102] = bytes([1, 0, 14])
            vector.write_bytes(h)
            search = root/"search.sqlite"
            with sqlite3.connect(search) as db:
                db.execute("CREATE TABLE places (name TEXT)")
            graph = root/"graph.bin"
            graph.write_bytes(b"synthetic graph placeholder")
            manifest = root/"manifest.json"
            m = {"region":"victorian-high-country",
                 "source_pbf_sha256":"b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3",
                 "components":[{"role":role,"path":p.name,"bytes":p.stat().st_size,
                                "sha256":sha(p)} for role,p in
                               [("vector",vector),("search",search),("routing",graph)]]}
            manifest.write_text(json.dumps(m))
            expected = sha(manifest)
            self.assertEqual(len(package(root, manifest, expected)["components"]),3)
            graph.write_bytes(b"corrupt")
            with self.assertRaises(ValueError):
                package(root, manifest, expected)
            with self.assertRaises(ValueError):
                package(root, manifest, "0"*64)
            with self.assertRaises(ValueError):
                safe_file(root, "../outside")
            vector.write_bytes(h[:127])
            with self.assertRaises(ValueError):
                pmtiles(vector)

if __name__ == "__main__":
    unittest.main()
