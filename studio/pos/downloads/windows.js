const button = document.getElementById('full-download');
const progress = document.getElementById('download-progress');
const status = document.getElementById('download-status');

async function readPart(base, part) {
  const response = await fetch(base + part.file, { credentials:'omit' });
  if (!response.ok) throw new Error('A download part is temporarily unavailable.');
  const data = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256',data);
  const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
  if (data.byteLength !== part.bytes || hash !== part.sha256) throw new Error('The installer could not be verified.');
  return data;
}

button.addEventListener('click',async () => {
  button.disabled = true;
  progress.hidden = false;
  progress.value = 0;
  status.textContent = 'Starting the download…';
  let url;
  try {
    const manifest = await fetch('/studio/pos/downloads/full-windows.json');
    if (!manifest.ok) throw new Error('The download information is temporarily unavailable.');
    const {base,name,bytes,parts} = await manifest.json();
    progress.max = bytes;
    const pieces = [];
    for (const part of parts) {
      pieces.push(await readPart(base,part));
      progress.value += part.bytes;
      status.textContent = `${Math.floor(progress.value / 1e6)} of ${Math.round(bytes / 1e6)} MB verified.`;
    }
    const file = new Blob(pieces,{ type:'application/octet-stream' });
    if (file.size !== bytes) throw new Error('The installer is incomplete.');
    url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.textContent = 'Save the verified installer';
    status.replaceChildren('Installer verified. ',link);
    link.click();
    button.hidden = true;
    window.addEventListener('pagehide',() => URL.revokeObjectURL(url),{ once:true });
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    status.textContent = error.message + ' Click Download Windows setup to retry.';
  } finally {
    button.disabled = false;
  }
});
