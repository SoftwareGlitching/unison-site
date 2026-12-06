/* UNISON: "Add to Home Screen" buttons (any element with data-install).
   iPhone / iPad: browsers there can't install a site by themselves, so the button shows the two taps to do it.
   Android / Chrome / Edge: the button installs the app directly. Hidden once UNISON is already on the home screen. */
(function () {
  const standalone = () => window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const inApp = /FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|Twitter|GSA\//.test(ua);
  let deferred = null;

  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; show(); });
  window.addEventListener("appinstalled", () => { deferred = null; hide(); });

  function hide() { document.querySelectorAll("[data-install]").forEach((b) => (b.style.display = "none")); }
  function show() { if (!standalone()) document.querySelectorAll("[data-install]").forEach((b) => (b.style.display = "")); }

  const shareIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-3px"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
  const plusIcon = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-3px"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/></svg>';

  function sheet(html) {
    let s = document.getElementById("installSheet");
    if (!s) {
      s = document.createElement("div");
      s.id = "installSheet";
      s.innerHTML = '<div class="is-card" role="dialog" aria-modal="true" aria-labelledby="isTitle"><h3 id="isTitle">Add UNISON to your Home Screen</h3><div class="is-body"></div><button class="is-ok" type="button">Got it</button></div>';
      const css = document.createElement("style");
      css.textContent = "#installSheet{position:fixed;inset:0;z-index:300;background:rgba(1,4,2,.72);display:none;align-items:flex-end;justify-content:center;padding:16px 16px calc(16px + env(safe-area-inset-bottom))}"
        + "#installSheet.on{display:flex}#installSheet .is-card{width:min(440px,100%);background:#06100a;border:1px solid #1a5530;border-radius:14px;padding:20px 18px;color:#d0ffde;font:15px/1.5 'IBM Plex Sans',system-ui,sans-serif}"
        + "#installSheet h3{margin:0 0 12px;font:600 15px 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.06em;color:#e6fff0}#installSheet ol{margin:0 0 14px;padding-left:22px}#installSheet li{margin:0 0 10px}"
        + "#installSheet b{color:#00ff66}#installSheet .is-note{color:#8fd3a5;font-size:13px;margin:0 0 14px}#installSheet .is-ok{width:100%;padding:12px;border-radius:9px;border:0;background:#00ff66;color:#00170a;font:600 14px 'IBM Plex Mono',monospace}"
        + "#installSheet .is-arrow{display:block;text-align:center;color:#00ff66;font-size:22px;margin-top:6px;animation:isb 1.2s ease-in-out infinite}@keyframes isb{50%{transform:translateY(5px)}}@media (prefers-reduced-motion:reduce){#installSheet .is-arrow{animation:none}}";
      document.head.appendChild(css);
      document.body.appendChild(s);
      s.addEventListener("click", (e) => { if (e.target === s || e.target.classList.contains("is-ok")) s.classList.remove("on"); });
    }
    s.querySelector(".is-body").innerHTML = html;
    s.classList.add("on");
    s.querySelector(".is-ok").focus();
  }

  async function install() {
    if (deferred) {                                   // Android, Chrome, Edge: real install
      deferred.prompt();
      try { await deferred.userChoice; } catch (e) {}
      deferred = null;
      return;
    }
    if (ios && inApp) {
      sheet('<p>This app\'s built-in browser can\'t add to the Home Screen. Tap <b>⋯</b> or <b>Share</b> and choose <b>Open in Safari</b>, then tap this button again.</p>');
    } else if (ios) {
      sheet('<ol><li>Tap the <b>Share</b> button ' + shareIcon + ' in the toolbar (at the bottom of Safari, or top-right on iPad).</li>'
        + '<li>Scroll down and tap <b>Add to Home Screen</b> ' + plusIcon + '.</li><li>Tap <b>Add</b>. UNISON opens full-screen like an app, with its own icon.</li></ol>'
        + '<p class="is-note">In Chrome on iPhone, the Share button is at the top-right.</p><span class="is-arrow" aria-hidden="true">↓</span>');
    } else {
      sheet('<ol><li>Open your browser menu (<b>⋮</b> or <b>⋯</b>).</li><li>Choose <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>'
        + '<p class="is-note">If you don\'t see it, open this page in Chrome, Edge or Safari.</p>');
    }
  }

  function wire() {
    document.querySelectorAll("[data-install]").forEach((b) => { if (!b.dataset.wired) { b.dataset.wired = "1"; b.addEventListener("click", (e) => { e.preventDefault(); install(); }); } });
    standalone() ? hide() : show();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire); else wire();
  window.unisonInstall = install;
})();
