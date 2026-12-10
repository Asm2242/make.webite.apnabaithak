import base64
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import tempfile

key, version, notes, exe_path = sys.argv[1:]
if not re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)', version):
    raise SystemExit('Use a numeric major.minor.patch version')
exe = pathlib.Path(exe_path)
with exe.open('rb') as stream:
    digest = hashlib.file_digest(stream, 'sha256').hexdigest()
payload = json.dumps({
    'version': version,
    'arch': 'amd64',
    'file': exe.name,
    'bytes': exe.stat().st_size,
    'sha256': digest,
    'notes': notes,
}, separators=(',', ':'), ensure_ascii=False).encode()
with tempfile.TemporaryDirectory() as scratch:
    message = pathlib.Path(scratch) / 'release.json'
    message.write_bytes(payload)
    signature = subprocess.check_output([
        'openssl', 'pkeyutl', '-sign', '-rawin', '-inkey', key, '-in', str(message),
    ])
out = exe.parent / 'desktop-amd64-release.json'
out.write_text(json.dumps({
    'payload': base64.b64encode(payload).decode(),
    'signature': base64.b64encode(signature).decode(),
}, indent=2) + '\n')
