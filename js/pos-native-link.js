const code = location.hash.slice(1);
const approve = document.getElementById('approve');
const status = document.getElementById('link-status');
if (/^[0-9a-f]{32}$/.test(code)) {
  approve.disabled = false;
  approve.addEventListener('click', async () => {
    approve.disabled = true;
    status.textContent = 'Linking this PC…';
    try {
      const response = await fetch('/api/pos-native-cloud', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'authorize', code }),
      });
      const data = await response.json();
      status.textContent = data.ok ? 'PC linked. Return to ASMs POS Desktop.' : data.message;
      approve.disabled = !!data.ok;
    } catch {
      status.textContent = 'Could not link the PC. Try again.';
      approve.disabled = false;
    }
  });
} else status.textContent = 'Open this page from ASMs POS Desktop to start linking.';
