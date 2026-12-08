# Linux/CI 版 SDK 下载：只取打包需要的 platform android.jar 与 build-tools（aapt2/zipalign/apksigner/d8）。
import hashlib, urllib.request, zipfile
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

root = Path(__file__).resolve().parent / 'tools'
root.mkdir(exist_ok=True)
packages = [
    ('platform-36_r02.zip', '2c1a80dd4d9f7d0e6dd336ec603d9b5c55a6f576'),
    ('build-tools_r36_linux.zip', None),
]

def get(item):
    filename, expected = item
    target = root / filename
    if not target.exists():
        with urllib.request.urlopen('https://dl.google.com/android/repository/' + filename, timeout=180) as response, target.open('wb') as out:
            while chunk := response.read(1024 * 1024):
                out.write(chunk)
    if expected and hashlib.sha1(target.read_bytes()).hexdigest() != expected:
        raise RuntimeError('Checksum failed: ' + filename)
    with zipfile.ZipFile(target) as z:
        for entry in z.infolist():
            dest = (root / entry.filename).resolve()
            if not dest.is_relative_to(root):
                raise RuntimeError('Unsafe archive path')
        z.extractall(root)
    print('Ready: ' + filename, flush=True)

def make_executable():
    # zip 里不带 Unix 权限位，解压后 aapt2 / zipalign 会是不可执行的普通文件。
    for path in root.rglob('*'):
        if path.is_file() and path.suffix != '.zip':
            try:
                path.chmod(0o755)
            except OSError:
                pass

with ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(get, packages))
make_executable()
