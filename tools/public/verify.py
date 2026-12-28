"""Offline distribution checks. Does not install, change settings or start a network service."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import plistlib
import re
import stat
import subprocess
import tarfile
import zipfile

from desktop import OUTPUTS, ROOT, RUNTIME, sha, product_version, deb_version


def assert_manifest(directory):
    key = ROOT/'tools/public/release-public.pem'
    assert (directory/'release-public.pem').read_bytes() == key.read_bytes()
    script = """const fs=require('node:fs'),path=require('node:path');
const {verify,verifyFile}=require('./ui/updater/common.cjs');
const root=process.argv[1],key=fs.readFileSync('tools/public/release-public.pem');
const data=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
for(const platform of ['linux','darwin','win32']){
  const {asset,manifest}=verify(data,key,{platform,arch:'x64',current:0,runtime:process.argv[2]});
  if(manifest.channel!=='desktop'||!/^[a-f0-9]{40}$/.test(manifest.source_commit))throw Error('channel or commit');
  verifyFile(path.join(root,asset.sha256+'.tar.gz'),asset);
}"""
    subprocess.run(['node','-e',script,str(directory),RUNTIME],cwd=ROOT,check=True)
    return json.loads(base64.b64decode(json.loads((directory/'manifest.json').read_bytes())['payload']))


def ar(file):
    members = {}
    with file.open('rb') as stream:
        assert stream.read(8)==b'!<arch>\n'
        while header:=stream.read(60):
            assert len(header)==60 and header.endswith(b'\x60\n')
            name=header[:16].strip().rstrip(b'/').decode()
            size=int(header[48:58])
            assert name not in members and size>0
            members[name]=stream.read(size)
            assert len(members[name])==size
            if size%2:assert stream.read(1)==b'\n'
    return members


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_linux(directory, manifest):
    members=ar(directory/OUTPUTS['linux'])
    assert list(members)==['debian-binary','control.tar.gz','data.tar.gz'] and members['debian-binary']==b'2.0\n'
    with tarfile.open(fileobj=io.BytesIO(members['control.tar.gz']),mode='r:gz') as t:
        control=t.extractfile('control').read().decode()
        assert '\nArchitecture: amd64\n' in control and f"\nVersion: {deb_version(manifest)}\n" in control
    with tarfile.open(fileobj=io.BytesIO(members['data.tar.gz']),mode='r:gz') as t:
        for entry in t:
            name=PurePosixPath(entry.name)
            assert entry.isfile() and not name.is_absolute() and '..' not in name.parts and entry.uid==entry.gid==0
            assert not (entry.mode&0o6022) or (entry.name=='opt/notchshare-desktop/runtime/chrome-sandbox' and entry.mode==0o4755)
        prefix='opt/notchshare-desktop/'
        for p in ['usr/bin/notchshare-desktop',prefix+'runtime/electron',prefix+'runtime/chrome-sandbox']:
            assert t.getmember(p).mode&0o111
        assert t.extractfile(prefix+'runtime/electron').read(4)==b'\x7fELF'
        launcher=t.extractfile('usr/bin/notchshare-desktop').read()
        assert b'--no-sandbox' not in launcher and b'--install-root' in launcher
        kit=prefix+'updater/distribution/'
        assert t.extractfile(kit+'manifest.json').read()==(directory/'manifest.json').read_bytes()
        assert t.extractfile(kit+'release-public.pem').read()==(directory/'release-public.pem').read_bytes()
        assert digest(t.extractfile(kit+'application.tar.gz').read())==manifest['targets']['linux-x64']['sha256']
        entry=t.extractfile('usr/share/applications/io.notchshare.Desktop.desktop').read().decode('utf8')
        assert 'notchshare-desktop %f' in entry
        if 'product_version' in manifest:
            for locale in ('zh_CN','zh_TW','ja'):
                assert f'Comment[{locale}]=' in entry
            mime=t.extractfile('usr/share/mime/packages/io.notchshare.Desktop.xml').read().decode('utf8')
            for locale in ('zh_CN','zh_TW','ja'):
                assert f'xml:lang="{locale}"' in mime


def verify_mac(directory, manifest):
    with zipfile.ZipFile(directory/OUTPUTS['darwin']) as z:
        assert z.testzip() is None
        base='NotchShare.app/Contents/'
        names=set(z.namelist())
        assert len(names)==len(z.namelist())
        for item in z.infolist():
            assert item.filename.startswith(base) and '..' not in PurePosixPath(item.filename).parts
            if stat.S_ISLNK(item.external_attr>>16):
                name=z.read(item).decode()
                assert not name.startswith(('/', '\\')) and '..' not in PurePosixPath(name).parts
            if item.filename.endswith('/_CodeSignature/CodeResources'):
                records=plistlib.loads(z.read(item))
                assert all('\\' not in k for k in records.get('files2', {}))
            if item.filename.endswith('/Contents/Info.plist'):
                info=plistlib.loads(z.read(item))
                binary=item.filename[:-len('Info.plist')]+'MacOS/'+info['CFBundleExecutable']
                assert z.getinfo(binary).external_attr>>16&0o111, binary
        assert stat.S_ISLNK(z.getinfo(base+'Frameworks/Electron Framework.framework/Versions/Current').external_attr>>16)
        main=plistlib.loads(z.read(base+'Info.plist'))
        assert main['CFBundleIdentifier']=='io.notchshare.desktop.public'
        assert main['CFBundleShortVersionString']==product_version(manifest)
        assert main['CFBundleVersion']==(str(manifest['version']) if 'product_version' in manifest else RUNTIME)
        if 'product_version' in manifest:
            for locale in ('en','zh-Hans','zh-Hant','ja'):
                localized=z.read(base+f'Resources/{locale}.lproj/InfoPlist.strings').decode('utf-16')
                assert '"NSLocalNetworkUsageDescription"' in localized
            assert json.loads(z.read(base+'Resources/app/package.json'))['version']==product_version(manifest)
        assert base+'_CodeSignature/CodeResources' in names
        kit=base+'Resources/app/distribution/'
        assert z.read(kit+'manifest.json')==(directory/'manifest.json').read_bytes()
        assert z.read(kit+'release-public.pem')==(directory/'release-public.pem').read_bytes()
        assert digest(z.read(kit+'application.tar.gz'))==manifest['targets']['darwin-x64']['sha256']


def verify_windows(directory, root, manifest):
    with (directory/OUTPUTS['win32']).open('rb') as f:
        assert f.read(2)==b'MZ'
    assert (root/'.notchshare-desktop').read_text()=='NotchShare-Desktop-1'
    assert (root/'Uninstall.exe').is_file()
    assert (root/'runtime/electron.exe').is_file()
    kit=root/'updater/distribution'
    for f in ['manifest.json','release-public.pem']:
        assert (kit/f).read_bytes()==(directory/f).read_bytes()
    assert sha(kit/'application.tar.gz')==manifest['targets']['win32-x64']['sha256']


def verify_archives(directory, manifest):
    for name,meta in manifest['targets'].items():
        is_win=name=='win32-x64'
        with tarfile.open(directory/(meta['sha256']+'.tar.gz'),'r:gz') as t:
            seen=set()
            for x in t:
                assert x.isfile() and '..' not in PurePosixPath(x.name).parts and not x.name.startswith('/')
                if manifest['version']>=111:
                    assert not (x.uid or x.gid or x.uname or x.gname), 'private archive owner'
                    if x.name in ('target/release/notchd','target/release/notchd.exe','components/hostd/host-network.exe'):
                        binary=t.extractfile(x).read().replace(b'\\',b'/')
                        assert not re.search(rb'(?i)(?:[a-z]:/users|/users|/home)/[^/\0]{1,96}/',binary), 'private native build path'
                assert x.name.lower() not in seen and not x.name.startswith(('engines/','.local/','.git/'))
                assert not x.name.endswith(('.notchshare','.env','.key','.pem','.sqlite','.log'))
                seen.add(x.name.lower())
            assert len(seen)<=4096
            for s in ['ui/app/tailscale.cjs','ui/app/site-alerts.cjs','ui/app/site-invitation.cjs',
                      'ui/eisland/out/renderer/html/Workspace.html','ui/eisland/LICENSE','ui/app/island-studio/cat.js']:
                assert t.getmember(s).size
            if 'product_version' in manifest:
                for required in ('ui/app/product-version.cjs','ui/app/ssh-password.cjs','ui/app/desktop-support.cjs',
                                 'ui/app/island-studio/modules.js','ui/app/island-studio/dock-model.mjs',
                                 'ui/app/island-studio/dock.js','ui/app/island-studio/dock.css'):
                    assert t.getmember(required).size
            target='target/release/notchd'+('.exe' if is_win else '')
            assert t.getmember(target).mode&0o111
            if name=='darwin-x64':
                engine='ui/trial-rdp/sdl-freerdp'
                assert t.getmember(engine).mode&0o111
                assert digest(t.extractfile(engine).read())==t.extractfile('ui/trial-rdp/sha256').read().decode().strip()
                assert digest(t.extractfile(target).read())==json.load(t.extractfile('network-runtime.json'))['sha256']
            if is_win:
                assert t.getmember('components/hostd/manifest.json').size
                assert t.getmember('ui/app/island-studio/NotchShare.Screen.exe').size
            print(name,len(seen),'members')


def main():
    if not __debug__:raise SystemExit('Assertions required')
    p=argparse.ArgumentParser()
    p.add_argument('directory',type=Path)
    p.add_argument('--windows-root',type=Path,help='Directory created by Windows setup /S /VERIFY with an isolated /D= path')
    p.add_argument('--source',help='Expected full Git revision')
    a=p.parse_args()
    directory=a.directory.resolve(strict=True)
    manifest=assert_manifest(directory)
    if a.source:assert manifest['source_commit']==a.source
    verify_archives(directory,manifest)
    verify_linux(directory,manifest)
    verify_mac(directory,manifest)
    if a.windows_root:verify_windows(directory,a.windows_root.resolve(strict=True),manifest)
    else:print('Windows installed payload check skipped, provide --windows-root to include it')
    sums=directory/'SHA256SUMS'
    if sums.exists():
        for row in sums.read_text(encoding='ascii').splitlines():
            expected,filename=row.split('  ',1)
            assert filename==Path(filename).name and sha(directory/filename)==expected
    print('Verified v'+product_version(manifest),manifest['source_commit'])


if __name__=='__main__':
    main()
