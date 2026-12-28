"""Build public offline installers from authenticated update archives (Python 3.12+).

Use an empty scratch directory. The installer contains no downloaded profile,
environment file, update credential, service account or private signing key.
"""
import argparse
import base64
import hashlib
import json
import io
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import shutil
import stat
import struct
import subprocess
import tarfile
import zipfile
import zlib

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
def product_version(manifest):
    # Historical releases had only an integer update sequence.
    version=manifest.get("product_version",str(manifest["version"])+".0.0")
    if not isinstance(version,str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,3})(?:\.(?:0|[1-9][0-9]{0,3})){2}",version):
        raise ValueError("invalid product version")
    return version


def deb_version(manifest):
    # Epoch 1 ensures 1.1.0 upgrades installations of 108.0.0 and 109.0.0.
    return ("1:" if "product_version" in manifest else "")+product_version(manifest)


RUNTIME = '45.2.1'
RUNTIME_SHA256 = {
    'win32':'7c342aee45d5b4ccafe5dfe9037028796b082735a576e21e2b4e2d8422ebb727',
    'linux':'616efc1ae4784af1a4f3f0e8774e73e7030e7bd1708da9d09bcf543dfa499beb',
    'darwin':'308578d938129666a165f2a3b5c9e0fc866d553e6d53a38ca114bc5209b765f0',
}
OUTPUTS = {'win32':'NotchShare-Windows-x64-Setup.exe',
           'linux':'notchshare-uos-amd64.deb','darwin':'NotchShare-macOS-Intel.zip'}


def sha(file):
    with Path(file).open('rb') as reader:
        return hashlib.file_digest(reader, 'sha256').hexdigest()


def make_icon(size):
    """Original rounded N mark shared with workspace-window.cjs, at installer sizes."""
    def chunk(tag, data):
        return struct.pack('>I',len(data))+tag+data+struct.pack('>I',zlib.crc32(tag+data))
    buf=bytearray()
    for y in range(size):
        buf.append(0)
        v=(y+.5)/size
        for x in range(size):
            u=(x+.5)/size
            dist=max(0,abs(u-.5)-.23)**2+max(0,abs(v-.5)-.23)**2
            alpha=max(0,min(255,round(255*((.245-dist**.5)*size+.5))))
            white=.215<=v<=.785 and (abs(u-.275)<.066 or abs(u-.725)<.066 or
                    (abs(v-1.185*u+.0925)<.105 and .275<=u<=.725))
            buf.extend((255,255,255,alpha) if white else
                       (round(56-27*v+10*u),round(139-68*v-29*u),round(253-14*v),alpha))
    return (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',size,size,8,6,0,0,0))
            +chunk(b'IDAT',zlib.compress(buf,9))+chunk(b'IEND',b''))


def windows_icon():
    sizes=(16,24,32,48,64,128,256)
    images=[make_icon(n) for n in sizes]
    ico=struct.pack('<HHH',0,1,len(images))
    offset=6+16*len(images)
    for size,data in zip(sizes,images):
        ico+=struct.pack('<BBBBHHII',size%256,size%256,0,0,1,32,len(data),offset)
        offset+=len(data)
    return ico+b''.join(images)


def mac_icon():
    contents=b''
    for name,size in [(b'icp4',16),(b'icp5',32),(b'icp6',64),(b'ic07',128),
                      (b'ic08',256),(b'ic09',512),(b'ic10',1024)]:
        image=make_icon(size)
        contents+=name+struct.pack('>I',len(image)+8)+image
    return b'icns'+struct.pack('>I',len(contents)+8)+contents


def provision(platform, base, assets):
    common=ROOT/'ui/updater'
    base.mkdir(parents=True,exist_ok=True)
    for name in ('common.cjs','install.cjs'):
        shutil.copyfile(common/name,base/name)
    if platform=='darwin':
        shutil.copyfile(common/'mac-entry.cjs',base/'main.cjs')
        (base/'package.json').write_text(json.dumps({'name':'notchshare-desktop','main':'main.cjs',
            'productName':'NotchShare','version':assets.product}),encoding='utf8')
    else:
        shutil.copyfile(common/'desktop.cjs',base/'desktop.cjs')
    kit=base/'distribution'
    kit.mkdir()
    (kit/'public-channel.json').write_text('{"channel":"desktop"}\n',encoding='ascii')
    shutil.copyfile(HERE/'release-public.pem',kit/'release-public.pem')
    shutil.copyfile(assets.release/'manifest.json',kit/'manifest.json')
    package=assets.targets[platform+'-x64']
    source=assets.release/(package['sha256']+'.tar.gz')
    if sha(source)!=package['sha256'] or source.stat().st_size!=package['size']:
        raise ValueError('invalid archive')
    shutil.copyfile(source,kit/'application.tar.gz')


def tar_file(tar,name,data,mode=0o644):
    info=tarfile.TarInfo(name)
    info.size=len(data)
    info.mode=mode
    info.uid=info.gid=0
    info.uname=info.gname='root'
    tar.addfile(info,io.BytesIO(data))


def pack_ar(out, files):
    with out.open('xb') as w:
        w.write(b'!<arch>\n')
        for name,path in files:
            length=path.stat().st_size
            header=f'{name + "/":<16}{0:<12}{0:<6}{0:<6}{"100644":<8}{length:<10}'+chr(96)+'\n'
            assert len(header)==60
            w.write(header.encode('ascii'))
            with path.open('rb') as r:shutil.copyfileobj(r,w)
            if length%2:w.write(b'\n')


def linux(work,out,archive,assets):
    # The system-wide runtime is read-only. Updates are per user, never run as root.
    prefix='opt/notchshare-desktop'
    provision('linux',work/'updater',assets)
    data=work/'data.tar.gz'
    with tarfile.open(data,'w:gz',compresslevel=5,format=tarfile.GNU_FORMAT) as tar:
        total=0
        for member in archive.infolist():
            if member.is_dir():continue
            mode=0o755 if member.external_attr>>16 & 0o111 else 0o644
            if member.filename=='chrome-sandbox':mode=0o4755
            tar_file(tar,prefix+'/runtime/'+member.filename,archive.read(member),mode)
            total+=member.file_size
        for file in sorted((work/'updater').rglob('*')):
            if file.is_file():
                tar_file(tar,prefix+'/'+file.relative_to(work).as_posix(),file.read_bytes())
                total+=file.stat().st_size
        tar_file(tar,'usr/bin/notchshare-desktop',b"""#!/bin/sh
set -eu
umask 077
if [ "$(id -u)" = 0 ]; then echo 'Start NotchShare in your desktop session.' >&2; exit 1; fi
base=/opt/notchshare-desktop
exec "$base/runtime/electron" "$base/updater/desktop.cjs" --install-root "$HOME/.local/share/notchshare-desktop" "$@"
""",0o755)
        tar_file(tar,'usr/share/applications/io.notchshare.Desktop.desktop',"""[Desktop Entry]
Type=Application
Name=NotchShare
Comment=Connect personal computers, files and website alerts
Comment[zh_CN]=连接个人设备，收发文件，处理网站提醒
Comment[zh_TW]=連線個人裝置，收發檔案，處理網站提醒
Comment[ja]=端末を接続し、ファイルやサイトの通知を管理
Keywords=UOS;NotchShare;Remote Desktop;SSH;Tailscale;Website management;
Keywords[zh_CN]=UOS;联想开天;远程桌面;SSH;Tailscale;网站管理;灵动岛;
Icon=io.notchshare.Desktop
Exec=/usr/bin/notchshare-desktop %f
TryExec=/usr/bin/notchshare-desktop
Terminal=false
StartupNotify=true
Categories=Network;Utility;
MimeType=application/x-notchshare-connection;
""".encode())
        tar_file(tar,'usr/share/mime/packages/io.notchshare.Desktop.xml',"""<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <mime-type type="application/x-notchshare-connection"><comment>NotchShare website invitation</comment>
    <comment xml:lang="zh_CN">NotchShare 网站邀请</comment>
    <comment xml:lang="zh_TW">NotchShare 網站邀請</comment>
    <comment xml:lang="ja">NotchShare サイト招待</comment>
    <glob pattern="*.notchshare"/></mime-type>
</mime-info>
""".encode())
        tar_file(tar,'usr/share/icons/hicolor/256x256/apps/io.notchshare.Desktop.png',make_icon(256))
        tar_file(tar,'usr/share/doc/notchshare-desktop/copyright',
            (ROOT/'LICENSE').read_bytes()+b'\n'+(ROOT/'ui/eisland/LICENSE').read_bytes())
    control=work/'control.tar.gz'
    with tarfile.open(control,'w:gz',format=tarfile.GNU_FORMAT) as tar:
        tar_file(tar,'control',f"""Package: notchshare-desktop
Version: {assets.debversion}
Section: net
Priority: optional
Architecture: amd64
Maintainer: NotchShare <203660186+WuLan-creator@users.noreply.github.com>
Installed-Size: {total//1024+800}
Depends: libc6, libgtk-3-0, libnss3, libnspr4, libatk-bridge2.0-0, libx11-6, libxss1, libxtst6, libgbm1, libasound2, libdrm2, libnotify4, libsecret-1-0, xdg-utils, ca-certificates
Recommends: x11vnc, xauth, x11-utils, python3, flatpak, xdotool
Homepage: https://github.com/WuLan-creator/NotchShare-OSS
Description: NotchShare desktop and island
 Share files, input and clipboard between trusted computers. Receive website
 status updates and handle requests in a compact desktop panel.
""".encode())
    (work/'debian-binary').write_bytes(b'2.0\n')
    pack_ar(out,[(n,work/n) for n in ['debian-binary','control.tar.gz','data.tar.gz']])


def windows(work,out,archive,assets):
    provision('win32',work/'updater',assets)
    archive.extractall(work/'runtime')
    (work/'notchshare.ico').write_bytes(windows_icon())
    shutil.copyfile(ROOT/'ui/eisland/LICENSE',work/'LICENSE.txt')
    shutil.copyfile(HERE/'windows.nsi',work/'windows.nsi')
    subprocess.run([assets.nsis,'/V2','/DVERSION='+assets.product,'windows.nsi'],cwd=work,check=True)
    shutil.copyfile(work/'NotchShareDesktop.exe',out)


def mac(work,out,archive,assets):
    """A self-contained drag-to-Applications ZIP with a movable .app."""
    from normalize_macos import verify_pages
    app=work/'NotchShare.app'
    content=app/'Contents'
    resources=content/'Resources'
    executables=set()
    # Windows zipfile does not restore Unix symlinks or executable metadata.
    links={}
    for entry in archive.infolist():
        name=entry.filename
        mode=entry.external_attr>>16
        if not name.startswith('Electron.app/') or entry.is_dir():continue
        rel=name[len('Electron.app/'):].replace('Electron Helper','NotchShare Helper')
        if rel=='Contents/MacOS/Electron':rel='Contents/MacOS/NotchShare'
        if '/_CodeSignature/' in rel or rel in ('Contents/Resources/default_app.asar','Contents/Resources/electron.icns'):continue
        target=app/rel
        target.parent.mkdir(parents=True,exist_ok=True)
        if stat.S_ISLNK(mode):
            dest=archive.read(entry).decode('utf-8')
            if dest.startswith('/') or '..' in PurePosixPath(dest).parts:raise ValueError('unsafe framework symlink')
            links[target]=dest
            continue
        raw=archive.read(entry)
        if target.name=='Info.plist' and target.parent.name=='Contents':
            plist=plistlib.loads(raw)
            product=target.parent.parent.stem
            if target.parent.parent==app:
                if plist['CFBundleVersion']!=RUNTIME:raise ValueError('runtime does not match')
                plist.update(CFBundleIdentifier='io.notchshare.desktop.public',CFBundleIconFile='NotchShare.icns',
                    CFBundleShortVersionString=assets.product,CFBundleVersion=assets.bundle,
                    NSLocalNetworkUsageDescription='Find and pair computers on your local network.',
                    CFBundleDocumentTypes=[{'CFBundleTypeName':'NotchShare website invitation',
                        'CFBundleTypeExtensions':['notchshare'],'CFBundleTypeRole':'Viewer','LSHandlerRank':'Alternate',
                        'LSItemContentTypes':['io.notchshare.invitation']}],
                    UTExportedTypeDeclarations=[{'UTTypeIdentifier':'io.notchshare.invitation',
                        'UTTypeDescription':'NotchShare website invitation','UTTypeConformsTo':['public.json'],
                        'UTTypeTagSpecification':{'public.filename-extension':['notchshare']}}])
            else:
                suffix={'NotchShare Helper':'', 'NotchShare Helper (GPU)':'.GPU',
                        'NotchShare Helper (Plugin)':'.Plugin',
                        'NotchShare Helper (Renderer)':'.Renderer'}[product]
                plist['CFBundleIdentifier']='io.notchshare.desktop.public.helper'+suffix
            plist.update(CFBundleExecutable=product,CFBundleDisplayName=product,CFBundleName=product)
            raw=plistlib.dumps(plist)
        target.write_bytes(raw)
        if mode&0o111:
            executables.add(target)
            if os.name!='nt':target.chmod(0o755)
    for link,dest in sorted(links.items(),key=lambda e:e[0].name!='Current'):
        link.symlink_to(Path(dest),target_is_directory=(link.parent/dest).is_dir())
    for link in links:
        if not link.resolve(strict=True).is_relative_to(app):raise ValueError('broken runtime link')
    resources.mkdir(parents=True,exist_ok=True)
    for name in ('LICENSE','LICENSES.chromium.html'):
        (resources/name).write_bytes(archive.read(name))
    (resources/'NotchShare.icns').write_bytes(mac_icon())
    for locale,reason in {
        'en':'Find and pair computers on your local network.',
        'zh-Hans':'在局域网中发现电脑并进行配对。',
        'zh-Hant':'在區域網路中尋找電腦並配對。',
        'ja':'ローカルネットワーク上でコンピュータを検出してペアリングします。',
    }.items():
        folder=resources/(locale+'.lproj')
        folder.mkdir(exist_ok=True)
        (folder/'InfoPlist.strings').write_bytes(('"NSLocalNetworkUsageDescription" = "'+reason+'";\n').encode('utf-16'))
    provision('darwin',resources/'app',assets)
    if assets.signer:
        subprocess.run([assets.signer,'sign','--timestamp-url','none',str(app)],check=True)
    else:
        # Sign leaf executables first. On Intel macOS, --deep can omit the
        # framework's embedded libraries and Squirrel's Resources/ShipIt.
        for exe in sorted(executables, key=lambda f: (-len(f.parts),str(f))):
            if exe.parent.name=='MacOS' or exe.parent.parent.name=='Versions':
                continue  # The owning app or framework seals this entry point.
            with exe.open('rb') as f:
                if f.read(4)!=b'\xcf\xfa\xed\xfe':continue
            subprocess.run(['codesign','--force','--sign','-','--timestamp=none',str(exe)],check=True)
        subprocess.run(['codesign','--deep','--force','--sign','-',str(app)],check=True)
        subprocess.run(['codesign','--verify','--deep','--strict',str(app)],check=True)
    for exe in executables:
        with exe.open('rb') as f:
            if f.read(4)==b'\xcf\xfa\xed\xfe':verify_pages(exe)
    with zipfile.ZipFile(out,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for f in sorted(app.rglob('*')):
            rel=f.relative_to(work).as_posix()
            info=zipfile.ZipInfo(rel)
            info.create_system=3
            if f.is_symlink():
                info.external_attr=(stat.S_IFLNK|0o777)<<16
                z.writestr(info,links[f].encode())
            elif f.is_file():
                info.external_attr=(stat.S_IFREG|(0o755 if f in executables else 0o644))<<16
                z.writestr(info,f.read_bytes(),compress_type=zipfile.ZIP_DEFLATED)


def main():
    p=argparse.ArgumentParser()
    p.add_argument('platform',choices=OUTPUTS)
    p.add_argument('--work',type=Path,required=True)
    p.add_argument('--runtime',type=Path,required=True)
    p.add_argument('--release',type=Path,required=True)
    p.add_argument('--nsis',default='makensis')
    p.add_argument('--signer',type=Path)
    a=p.parse_args()
    if not __debug__:raise ValueError('verification disabled')
    a.release=a.release.resolve(strict=True)
    work=a.work.resolve()/a.platform
    work.mkdir(parents=True,exist_ok=False)
    if a.signer:a.signer=a.signer.resolve(strict=True)
    envelope=json.loads((a.release/'manifest.json').read_bytes())
    verify="""const fs=require('node:fs');const {verify}=require('./ui/updater/common.cjs');
const m=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
const p=fs.readFileSync('tools/public/release-public.pem');
const {manifest}=verify(m,p,{platform:process.argv[2],arch:'x64',current:0,runtime:process.argv[3]});
if(manifest.channel!=='desktop')throw Error('wrong release channel');
"""
    subprocess.run(['node','-e',verify,str(a.release/'manifest.json'),a.platform,RUNTIME],cwd=ROOT,check=True)
    manifest=json.loads(base64.b64decode(envelope['payload']))
    a.version=manifest['version']
    a.product=product_version(manifest)
    a.bundle=str(a.version) if 'product_version' in manifest else RUNTIME
    a.debversion=deb_version(manifest)
    a.targets=manifest['targets']
    runtime=a.runtime/f'electron-v{RUNTIME}-{a.platform}-x64.zip'
    if sha(runtime)!=RUNTIME_SHA256[a.platform]:raise ValueError('wrong runtime')
    out=a.release/OUTPUTS[a.platform]
    if out.exists():raise FileExistsError(out)
    with zipfile.ZipFile(runtime) as src:
        {'darwin':mac,'linux':linux,'win32':windows}[a.platform](work,out,src,a)
    print(out.name,out.stat().st_size,sha(out))


if __name__=='__main__':
    main()
