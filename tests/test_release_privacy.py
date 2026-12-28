"""Offline tests for the metadata and path policy applied to update bundles."""
import io
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'tools/candidate'))
from pack import check_native_paths, portable_header


class PortableRelease(unittest.TestCase):
    def test_header_clears_local_owner_and_keeps_executable(self):
        for source, mode in ((0o100755, 0o755), (0o100664, 0o644)):
            header = tarfile.TarInfo('app/test')
            header.uname, header.gname = 'builder', 'operator'
            header.uid, header.gid, header.mtime = 135, 20, 100
            header.mode = source
            buf = io.BytesIO()
            with tarfile.open(fileobj=buf, mode='w', format=tarfile.USTAR_FORMAT) as archive:
                archive.addfile(portable_header(header))
            buf.seek(0)
            with tarfile.open(fileobj=buf, mode='r') as archive:
                item = archive.next()
                self.assertEqual((item.uid, item.gid, item.uname, item.gname, item.mtime), (0, 0, '', '', 0))
                self.assertEqual(item.mode, mode)

    def test_unmapped_local_path_rejected_in_app_and_host(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            for target in ('target/release/notchd', 'target/release/notchd.exe', 'components/hostd/host-network.exe'):
                file = root / target
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(b'code\0' + str(Path.home()/'cargo'/'path').encode())
                with self.assertRaisesRegex(ValueError, 'private build path'):
                    check_native_paths(root)
                file.write_bytes(b'code\0/build/cargo/path')
                check_native_paths(root)
