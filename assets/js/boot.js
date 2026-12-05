/* FCL Fleet — loader.
   On this computer the plain data file (fcl-data.js) is present and the app starts at once.
   On the hosted site only the encrypted copy (fcl-data.enc.js) exists: ask for the password,
   decrypt in the browser, then start the app. */
(function () {
  const APP = ['ui.js', 'xlsx.js', 'data.js', 'fcl-live.js', 'app.js', 'actions.js', 'pages-ops.js', 'pages-biz.js', 'pages-gov.js', 'pages-fcl.js', 'reports-fcl.js'];
  const root = document.getElementById('app');
  const load = (src) => new Promise((ok, fail) => { const s = document.createElement('script'); s.src = 'assets/js/' + src; s.async = false; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
  const start = async () => { for (const f of APP) await load(f); window.App.boot(); };
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const KEY = 'fcl.site.key';

  async function decrypt(pw) {
    const E = window.FCL_ENC;
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(E.salt), iterations: E.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(E.iv) }, key, b64(E.data));
    window.FCL_DATA = JSON.parse(new TextDecoder().decode(plain));
    delete window.FCL_ENC;
  }

  function gate() {
    root.innerHTML = `<div class="gate"><form class="gate-card" autocomplete="off">
      <img src="assets/img/fcl-logo-white.svg" alt="FCL — Fidahussein &amp; Company Ltd" class="gate-logo">
      <div class="gate-title">Fleet operations</div>
      <div class="gate-sub">This site holds FCL's operational data. Enter the access password to continue.</div>
      <input type="password" class="gate-input" placeholder="Access password" aria-label="Access password" autofocus>
      <button type="submit" class="gate-btn">Open</button>
      <div class="gate-err" role="alert"></div>
    </form></div>`;
    const f = root.querySelector('form'), inp = f.querySelector('input'), btn = f.querySelector('button'), err = f.querySelector('.gate-err');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!inp.value) return;
      btn.disabled = true; btn.textContent = 'Opening…'; err.textContent = '';
      try {
        await decrypt(inp.value);
        try { sessionStorage.setItem(KEY, inp.value); } catch (x) {}
        root.innerHTML = '<div class="gate"><div class="gate-sub">Loading FCL Fleet…</div></div>';
        await start();
      } catch (x) {
        btn.disabled = false; btn.textContent = 'Open';
        err.textContent = window.FCL_DATA ? 'The app could not start. Please reload the page.' : 'That password is not correct.';
        inp.select();
      }
    });
  }

  async function run() {
    if (window.FCL_DATA) return start();            // this computer: plain data file
    try { await load('fcl-data.enc.js'); } catch (e) {}
    if (!window.FCL_ENC) return start();            // no data at all: app opens empty
    let saved = null; try { saved = sessionStorage.getItem(KEY); } catch (e) {}
    if (saved) { try { await decrypt(saved); return start(); } catch (e) {} }
    gate();
  }
  run();
})();
