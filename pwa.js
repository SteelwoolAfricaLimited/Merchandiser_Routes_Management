/* Registers the service worker, shows an Install button, and warns when the phone is offline. */
(function () {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
  let deferred = null;
  const btn = document.getElementById('install');
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; if (btn) btn.style.display = 'block'; });
  if (btn) btn.addEventListener('click', async () => {
    if (!deferred) return;
    btn.style.display = 'none'; deferred.prompt(); try { await deferred.userChoice; } catch (e) {} deferred = null;
  });
  window.addEventListener('appinstalled', () => { if (btn) btn.style.display = 'none'; });
  const bar = document.getElementById('offline');
  const sync = () => { if (bar) bar.style.display = navigator.onLine === false ? 'block' : 'none'; };
  window.addEventListener('online', sync); window.addEventListener('offline', sync); sync();
})();
