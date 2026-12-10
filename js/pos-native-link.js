const code = location.hash.slice(1);
const setup = new URLSearchParams(location.search).get('setup') === '1';
const approve = document.getElementById('approve');
const signIn = document.getElementById('link-signin');
const status = document.getElementById('link-status');
const valid = /^[0-9a-f]{32}$/.test(code);
if (setup) {
  signIn.href = '/?signin=pos&provider=google#' + (valid ? code : '');
  signIn.removeAttribute('target');
  signIn.textContent = 'Sign in with Google';
  document.getElementById('link-copy').textContent = 'Sign in to activate this PC and enable ASM cloud backup for its sales and stock.';
  approve.hidden = true;
}

async function authorize() {
  approve.disabled = true;
  status.textContent = 'Verifying your account…';
  try {
    const response = await fetch('/api/pos-native-cloud', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'authorize', code }),
    });
    const data = await response.json();
    if (data.ok) {
      signIn.hidden = true;
      status.textContent = setup ? 'Google sign-in complete. Return to ASMs POS Desktop to activate.' : 'PC linked. Return to ASMs POS Desktop.';
    } else {
      status.textContent = data.message;
      approve.disabled = false;
    }
  } catch {
    status.textContent = 'Could not verify this PC. Try again.';
    approve.disabled = false;
  }
}

if (valid) {
  if (setup) authorize();
  else {
    approve.disabled = false;
    approve.addEventListener('click', authorize);
  }
} else {
  signIn.hidden = true;
  status.textContent = 'Open this page from ASMs POS Desktop to start setup.';
}
