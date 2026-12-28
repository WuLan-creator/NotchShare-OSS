"""Build a native portable candidate and a small application-only update tar.

Run on EACH target; never copies Windows runtime/binaries onto UOS.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import tarfile
from licenses import collect

ROOT=Path(__file__).resolve().parents[2]
# Already installed supervisors reject larger archives. Drop only dependency
# development settings, never package metadata, license text or runtime files.
DEV_FILES={'.gitignore','.npmignore','.travis.yml','.editorconfig','.release-please-manifest.json',
           '.prettierrc.yaml','.prettierrc.js','.eslintrc.json','.prettierignore','.gitattributes',
           '.jshintrc','.eslintignore','.taprc','package-lock.json','tsconfig.json','eslint.config.js',
           'release-please-config.json','vitest.config.mts','commitlint.config.js','commitlint.config.mjs'}
STUDIO_DEV_FILES={'live.cjs','main.cjs','trial-core.cjs','unix-trial.cjs','primary-frame.cs'}
RDP_NOTICES=('FreeRDP-3.34.2-LICENSE.txt','SDL3-3.4.22-LICENSE.txt','SDL3_ttf-3.2.2-LICENSE.txt',
             'FreeType-2.15.0-LICENSE.txt','OpenSSL-3.5.10-LICENSE.txt','OpenSans-OFL.txt')
MAX_ARCHIVE=64*1024*1024
MAX_UNPACKED=128*1024*1024


def copy_app_sources(destination):
    # A packaged app always runs its signed release core. Do not distribute
    # worktree launchers, demo entry points, or the v102 core swap utility.
    source=ROOT/'ui/app'
    skip_cache=shutil.ignore_patterns('__pycache__','*.pyc','.DS_Store')
    def ignore(directory,names):
        ignored=skip_cache(directory,names)
        if Path(directory)==source/'island-studio':
            ignored.update(STUDIO_DEV_FILES)
        return ignored
    shutil.copytree(str(source),str(destination/'ui/app'),ignore=ignore)


def local_component(directory,name):
    source=ROOT/'.local'/directory/name
    if (source.resolve()!=source or not source.is_file() or
            not 0<source.stat().st_size<=MAX_ARCHIVE):
        raise ValueError('invalid_release_component: '+name)
    return source


def install_remote_components(destination,target):
    if target=='win32':
        source=local_component('windows-console','NotchShare.Screen.exe')
        data=source.read_bytes()
        offset=int.from_bytes(data[60:64],'little')
        if data[:2]!=b'MZ' or offset<64 or data[offset:offset+6]!=b'PE\x00\x00\x64\x86':
            raise ValueError('invalid_windows_screen_helper')
        shutil.copyfile(source,destination/'ui/app/island-studio'/source.name)
    elif target=='darwin':
        directory=destination/'ui/trial-rdp'
        directory.mkdir(mode=0o700)
        for name in ('sdl-freerdp','sha256')+RDP_NOTICES:
            shutil.copyfile(local_component('mac-rdp',name),directory/name)
        binary=directory/'sdl-freerdp'
        if hashlib.sha256(binary.read_bytes()).hexdigest()!=(directory/'sha256').read_text(encoding='ascii').strip():
            raise ValueError('invalid_mac_rdp_digest')
        binary.chmod(0o700)
        subprocess.run(['lipo',str(binary),'-verify_arch','x86_64'],check=True)
        subprocess.run(['codesign','--verify','--strict',str(binary)],check=True)


def portable_header(member):
    # The updater only needs the file name, bytes, and executable bit.
    # USTAR otherwise includes the assembler's login name in every header.
    member.uid=member.gid=member.mtime=0
    member.uname=member.gname=''
    member.mode=0o755 if member.mode & 0o111 else 0o644
    return member


def check_native_paths(app):
    paths=(Path.home(),ROOT)
    forbidden={str(p).replace('\\','/')+'/' for p in paths}
    for name in ('target/release/notchd','target/release/notchd.exe','components/hostd/host-network.exe'):
        file=app/name
        if not file.is_file():continue
        data=file.read_bytes().replace(b'\\',b'/')
        if any(path.encode() in data for path in forbidden):
            raise ValueError('private build path in '+name+'; rebuild with --remap-path-prefix')


def update_entries(app):
    check_native_paths(app)
    files=sorted(p for p in app.rglob('*') if p.is_file())
    if len(files)>4096:
        raise ValueError('update_too_many_entries: %d (max 4096)' % len(files))
    # Installed updaters bound the decompressed tar, including headers,
    # padding, two end blocks and the final 10 KiB record.
    block=tarfile.BLOCKSIZE
    size=2*block+sum(block+((p.stat().st_size+block-1)//block)*block for p in files)
    size=((size+tarfile.RECORDSIZE-1)//tarfile.RECORDSIZE)*tarfile.RECORDSIZE
    if size>MAX_UNPACKED:
        raise ValueError('update_unpacked_too_large: %d (max %d)' % (size,MAX_UNPACKED))
    return files


def confirm_component_inputs(commit):
    # Reusing a binary is safe only when the workspace's Rust inputs still
    # match its signed source revision, including the dependency lockfile.
    import re
    if not re.fullmatch('[0-9a-f]{40}',commit):
        raise ValueError('network_runtime_source')
    code=subprocess.call(['git','diff','--quiet',commit,'--','Cargo.lock','Cargo.toml','crates','rust-toolchain.toml'],cwd=str(ROOT))
    if code!=0:
        raise ValueError('network_runtime_source_changed')


def reuse_intel_runtime(directory,target,public_key):
    # The executable is read from a previously signed release, never an
    # arbitrary installed profile. Check both signature and archive bytes.
    check="""
const fs=require('fs'),path=require('path');
const {verify,verifyFile}=require('./ui/updater/common.cjs');
const [dir,key]=process.argv.slice(1);
const envelope=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
const {manifest,asset}=verify(envelope,fs.readFileSync(key),{platform:'darwin',arch:'x64',runtime:'45.2.1',current:0});
if(manifest.channel!=='candidate')throw Error('wrong_channel');
verifyFile(path.join(dir,asset.sha256+'.tar.gz'),asset);
console.log(JSON.stringify({commit:manifest.source_commit,hash:asset.sha256}));
"""
    details=json.loads(subprocess.check_output(['node','-e',check,str(directory.resolve()),str(public_key.resolve())],cwd=str(ROOT)))
    confirm_component_inputs(details['commit'])
    with (directory/(details['hash']+'.tar.gz')).open('rb') as archive:
        if hashlib.sha256(archive.read()).hexdigest()!=details['hash']:
            raise ValueError('network_runtime_mismatch')
        archive.seek(0)
        with tarfile.open(fileobj=archive,mode='r:gz') as tar:
            entry=tar.getmember('target/release/notchd')
            if not entry.isfile() or not 0<entry.size<=64*1024*1024:
                raise ValueError('network_runtime_mismatch')
            content=tar.extractfile(entry).read()
            if len(content)!=entry.size:
                raise ValueError('network_runtime_mismatch')
            target.write_bytes(content)
    return details['commit']


def application(destination,public_key,desktop_host=None,intel_runtime=None):
    # Builtin renderer imports are bundled by build-ui; retain manifests and source
    # beside the app for Rust's builtin registry and complete application updates.
    copy_app_sources(destination)
    for directory in ['ui/updater','ui/island','ui/sdk','ui/vendor','out/candidate','modules']:
        shutil.copytree(str(ROOT/directory),str(destination/directory),ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
    shutil.copytree(str(ROOT/'examples/monitor-provider'),str(destination/'examples/monitor-provider'))
    shutil.copytree(str(ROOT/'node_modules/ws'),str(destination/'node_modules/ws'))
    if desktop_host is not None:
        if os.name=='nt':
            raise ValueError('desktop_host_requires_uos')
        component=destination/'engines/x11vnc'
        binary=desktop_host/'usr/bin/x11vnc'
        notice=desktop_host/'usr/share/doc/x11vnc/copyright'
        expected='7f7836509ca096368deeaa52ef278b4ab1014b4c75a3f33e2f148297d4028642'
        if hashlib.sha256(binary.read_bytes()).hexdigest()!=expected or not notice.is_file():
            raise ValueError('desktop_host_package_invalid')
        for file in (binary,notice):
            target=component/file.relative_to(desktop_host)
            target.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(file,target)
        shutil.copy2('/usr/share/common-licenses/GPL-2',component/'COPYING')
    eisland=ROOT/'ui/eisland';deployed=destination/'ui/eisland'
    if (eisland/'out/main/index.js').is_file():
        for directory in ['out','resources']:
            shutil.copytree(str(eisland/directory),str(deployed/directory))
        for name in ['package.json','LICENSE','README.md','NOTCHSHARE-UPSTREAM.json']:
            shutil.copy2(str(eisland/name),str(deployed/name))
        packages=json.loads(subprocess.check_output(['node',str(ROOT/'tools/candidate/eisland_dependencies.cjs'),str(ROOT)],encoding='utf-8'))
        skip={'node_modules','test','tests','docs','coverage','.github','benchmark','benchmarks','examples','Sources','native'}
        for package in packages:
            source=Path(package['directory']);target=deployed/'node_modules'/package['destination']
            for parent,dirs,files in os.walk(source):
                dirs[:]=[d for d in dirs if d not in skip]
                for name in files:
                    if name in DEV_FILES:continue
                    # Match the documented --ignore-scripts install. A local
                    # postinstall can download a host-only 79 MiB executable.
                    # Format conversion uses the user's external FFmpeg.
                    if package['name']=='ffmpeg-static' and name in ('ffmpeg','ffmpeg.exe'):continue
                    # Node's Tesseract loader uses .js + external .wasm; the
                    # inline browser-only .wasm.js duplicates are not imported.
                    if package['name']=='tesseract.js-core' and name.endswith('.wasm.js'):continue
                    if name.endswith(('.map','.d.ts','.d.mts','.d.cts','.js.flow','.ts','.cc','.cpp','.c','.h','.hpp','.pdb')):continue
                    if name.lower().endswith('.md') and not name.upper().startswith(('LICENSE','LICENCE','COPYING','NOTICE')):continue
                    file=Path(parent)/name;output=target/file.relative_to(source);output.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(str(file),str(output))
        (deployed/'runtime-dependencies.json').write_text(json.dumps([{k:v for k,v in p.items() if k!='directory'} for p in packages],indent=2),encoding='utf-8')
    if os.name=='nt':
        compiler=Path(os.environ['SystemRoot'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
        subprocess.run([str(compiler),'/nologo','/optimize+','/target:exe','/warnaserror+',
                        '/out:'+str(destination/'ui/app/island-drag.exe'),str(ROOT/'ui/app/island-drag.cs')],check=True)
    if platform.system()=='Darwin':
        helper=destination/'ui/app/notch-mac'
        subprocess.run(['xcrun','swiftc','-O','-module-cache-path',str(ROOT/'target/swift-cache'),
                        str(ROOT/'ui/app/notch-mac.swift'),'-o',str(helper)],check=True)
        subprocess.run(['codesign','--force','--sign','-',str(helper)],check=True)
        subprocess.run([str(helper),'probe'],check=True,stdout=subprocess.DEVNULL)
        input_helper=destination/'ui/app/notch-input'
        subprocess.run(['xcrun','swiftc','-O','-warnings-as-errors','-module-cache-path',str(ROOT/'target/swift-cache'),
                        str(ROOT/'ui/app/notch-input.swift'),'-o',str(input_helper)],check=True)
        subprocess.run(['codesign','--force','--sign','-','--identifier','io.notchshare.desktop.input',str(input_helper)],check=True)
        subprocess.run(['codesign','--verify','--strict',str(input_helper)],check=True)
        # Geometry and mapping checks only. No permission requests or input taps.
        subprocess.run([str(input_helper),'check'],check=True,stdout=subprocess.DEVNULL)
    executable='notchd.exe' if os.name=='nt' else 'notchd'
    target=destination/'target/release'/executable
    target.parent.mkdir(parents=True,exist_ok=True)
    if intel_runtime is not None:
        source_revision=reuse_intel_runtime(intel_runtime,target,public_key)
    else:
        shutil.copy2(str(ROOT/'target/release'/executable),str(target))
    host_pointer=ROOT/'artifacts/hostd/current.json'
    if os.name=='nt' and host_pointer.is_file():
        version=json.loads(host_pointer.read_text())['version'];component=host_pointer.parent/str(version)
        script="const fs=require('node:fs');require(process.argv[1]).verify(process.argv[2],fs.readFileSync(process.argv[3]));"
        subprocess.run(['node','-e',script,str(ROOT/'ui/app/host-installer.cjs'),str(component),str(public_key)],cwd=ROOT,check=True)
        shutil.copytree(str(component),str(destination/'components/hostd'))
    if os.name!='nt':
        target.chmod(0o755)
    if platform.system()=='Darwin':
        if intel_runtime is None:
            subprocess.run(['codesign','--force','--sign','-','--identifier','io.notchshare.desktop.core',str(target)],check=True)
            source_revision=subprocess.check_output(['git','rev-parse','HEAD'],cwd=str(ROOT)).decode().strip()
        subprocess.run(['codesign','--verify','--strict',str(target)],check=True)
        (destination/'network-runtime.json').write_text(json.dumps({
            'source_commit':source_revision,'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),'ipc':1
        }),encoding='utf-8')
    # Every application update carries its own dependency notices, including
    # crates introduced after the original portable runtime was installed.
    licenses=destination/'licenses';licenses.mkdir()
    shutil.copyfile(str(ROOT/'ui/wisland/LICENSE'),str(licenses/'WIsland-MIT'))
    for name in ['LICENSE','THIRD_PARTY_NOTICES.md']:
        shutil.copyfile(str(ROOT/name),str(licenses/name))
    collect(ROOT,licenses)


def main():
    p=argparse.ArgumentParser();p.add_argument('--output',required=True);p.add_argument('--version',type=int,required=True);p.add_argument('--public-key',required=True);p.add_argument('--application-only',action='store_true');p.add_argument('--git',default='git')
    p.add_argument('--desktop-host',type=Path,help='Root of the verified x11vnc package extracted on UOS')
    group=p.add_mutually_exclusive_group()
    group.add_argument('--intel-runtime',type=Path,help='Previous signed candidate directory for a UI-only release')
    group.add_argument('--new-intel-runtime',action='store_true',help='Component update with separately tested network permissions')
    args=p.parse_args()
    if args.version<1:raise ValueError('positive_version_required')
    target={'Windows':'win32','Darwin':'darwin','Linux':'linux'}.get(platform.system())
    if not target:raise ValueError('unsupported_platform')
    if target=='darwin' and (not args.application_only or args.desktop_host):
        raise ValueError('use_intel_application_release_and_macos_installer')
    if target!='darwin' and (args.intel_runtime is not None or args.new_intel_runtime):
        raise ValueError('intel_runtime_wrong_target')
    if target=='darwin' and args.version>=98 and args.intel_runtime is None and not args.new_intel_runtime:
        raise ValueError('choose_reviewed_intel_runtime_or_explicit_component_upgrade')
    if platform.machine().lower() not in ['amd64','x86_64']:raise ValueError('unverified_architecture')
    out=Path(args.output).resolve();out.mkdir(parents=True,exist_ok=False)
    app=out/'releases'/str(args.version);app.mkdir(parents=True);application(app,Path(args.public_key),args.desktop_host,args.intel_runtime)
    if args.version>=103:
        install_remote_components(app,target)
    archive=out.parent/('application-'+target+'-x64-v'+str(args.version)+'.tar.gz')
    files=update_entries(app)
    with tarfile.open(str(archive),'w:gz',compresslevel=6,format=tarfile.USTAR_FORMAT,dereference=True) as tar:
        for file in files:
            if file.is_file():tar.add(str(file),arcname=str(file.relative_to(app)).replace('\\','/'),recursive=False,filter=portable_header)
    if archive.stat().st_size>MAX_ARCHIVE:
        raise ValueError('update_archive_too_large: %d (max %d)' % (archive.stat().st_size,MAX_ARCHIVE))
    result={'directory':str(out),'archive':str(archive),'version':args.version,'platform':target,'arch':'x64','ipc':1,'runtime':'45.2.1','size':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'source_commit':subprocess.check_output([args.git,'rev-parse','HEAD'],cwd=str(ROOT)).decode().strip()}
    result['file_count']=len(files)
    (out/'build.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    if args.application_only:
        print(json.dumps(result));return
    shutil.copytree(str(ROOT/'node_modules/electron/dist'),str(out/'runtime'),symlinks=False)
    shutil.copytree(str(ROOT/'ui/updater'),str(out/'updater'))
    shutil.copyfile(args.public_key,str(out/'release-public.pem'))
    (out/'current.json').write_text(json.dumps({'version':args.version,'previous':None}),encoding='utf-8')
    (out/'release-info.json').write_text(json.dumps({'version':args.version,'platform':target,'arch':'x64','ipc':1,'runtime':'45.2.1','candidate':True}),encoding='utf-8')
    licenses=out/'licenses';licenses.mkdir()
    for name in ['LICENSE','THIRD_PARTY_NOTICES.md']:
        shutil.copyfile(str(ROOT/name),str(licenses/name))
    for package in ['react','react-dom']:
        shutil.copyfile(str(ROOT/'node_modules'/package/'LICENSE'),str(licenses/(package+'-LICENSE')))
    collect(ROOT,licenses)
    if target=='win32':
        (out/'StartNotchShare.cmd').write_bytes(b'@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"%~dp0runtime\\electron.exe" "%~dp0updater\\launch.cjs" --root "%~dp0."\r\nif errorlevel 1 pause\r\n')
    else:
        (out/'StartNotchShare.sh').write_text('#!/bin/sh\nset -eu\nHERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexport ELECTRON_RUN_AS_NODE=1\nexec "$HERE/runtime/electron" "$HERE/updater/launch.cjs" --root "$HERE"\n',encoding='utf-8')
        (out/'StartNotchShare.sh').chmod(0o755)
        (out/'NotchShare-Candidate.desktop').write_text('[Desktop Entry]\nType=Application\nName=NotchShare Candidate\nName[zh_CN]=NotchShare 验收候选\nExec="'+str(out/'StartNotchShare.sh')+'"\nTerminal=false\nCategories=Utility;\n',encoding='utf-8')
        (out/'NotchShare-Candidate.desktop').chmod(0o755)
    note='NotchShare 验收候选\n双击 StartNotchShare 启动；Ctrl+Alt+Shift+N 展开，Esc 收起，托盘可退出。\n首次配对：UOS 生成邀请并粘贴到 Windows，两边核对六位码后确认。\n支持文件、文件夹、暂停续传；对端接收后完成校验。\n原版软件仍保留。包含默认暂停的剪贴板和键鼠共享，先关闭旧版对应功能再启用。远控和完整计划验收尚未完成，不作为正式替代版。\nUOS 自动检查已配对 Windows 的签名发布，先下载；传输空闲后可点击重启应用。\n设置、身份、收件与历史在独立用户目录，更新不覆盖这些数据。\n'
    if args.version>=100:
        note=(ROOT/'docs/desktop-guide.md').read_text(encoding='utf-8')
    (out/'README-验收.txt').write_text(note,encoding='utf-8')
    (out/'build.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
    print(json.dumps(result))


if __name__=='__main__':main()
