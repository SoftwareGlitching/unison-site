// UNISON intro: a 3-second "breach" sequence every time the site or app opens. Tap anywhere to skip.
// Respects "reduce motion" (a quick fade instead).
(() => {
  if (window.__unisonIntro) return; window.__unisonIntro = true;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const css = `
#u-intro{position:fixed;inset:0;z-index:9999;background:#010302;color:#c9ffd9;font:13px/1.6 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;
  display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:pointer;-webkit-user-select:none;user-select:none}
#u-intro canvas{position:absolute;inset:0;width:100%;height:100%;opacity:.55}
#u-intro::before{content:"";position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(to bottom,rgba(255,255,255,.035) 0 1px,transparent 1px 3px);z-index:2}
#u-intro::after{content:"";position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 50%,transparent 45%,rgba(0,0,0,.75) 100%);z-index:2}
#u-intro .ui-core{position:relative;z-index:3;width:min(520px,88vw);text-align:left}
#u-intro .ui-log div{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#6fc58b;height:1.6em}
#u-intro .ui-log b{color:#00ff66;font-weight:600} #u-intro .ui-log i{color:#39ffd0;font-style:normal}
#u-intro .ui-bar{height:2px;background:#0f3019;margin:14px 0 26px;overflow:hidden}
#u-intro .ui-bar span{display:block;height:100%;width:0;background:#00ff66;box-shadow:0 0 12px #00ff66}
#u-intro .ui-mark{display:flex;align-items:center;justify-content:center;gap:16px;opacity:0;transform:scale(.92)}
#u-intro .ui-mark svg{width:58px;height:58px;overflow:visible;filter:drop-shadow(0 0 14px rgba(0,255,102,.7))}
#u-intro .ui-mark circle{fill:none;stroke-width:2.6;transform-box:fill-box;transform-origin:center}
#u-intro .ui-mark .a{stroke:#00ff66} #u-intro .ui-mark .b{stroke:#39ffd0}
#u-intro .ui-name{position:relative;font-family:"Orbitron","JetBrains Mono",monospace;font-weight:900;font-size:clamp(34px,9vw,58px);letter-spacing:.28em;color:#e6fff0;text-shadow:0 0 18px rgba(0,255,102,.75),0 0 40px rgba(0,255,102,.35)}
#u-intro .ui-name::before,#u-intro .ui-name::after{content:"UNISON";position:absolute;inset:0;opacity:0}
#u-intro .ui-name::before{color:#00e5ff} #u-intro .ui-name::after{color:#ff2a6d}
#u-intro .ui-ok{margin:22px auto 0;width:max-content;padding:6px 16px;border:1px solid #00ff66;color:#00ff66;letter-spacing:.32em;font-weight:700;font-size:12px;opacity:0;
  text-shadow:0 0 8px rgba(0,255,102,.8);box-shadow:0 0 18px rgba(0,255,102,.35),inset 0 0 12px rgba(0,255,102,.15)}
#u-intro .ui-skip{position:absolute;z-index:3;bottom:calc(18px + env(safe-area-inset-bottom));left:0;right:0;text-align:center;color:#3b7d52;font-size:11px;letter-spacing:.2em}
#u-intro.go .ui-mark{animation:uiMark .5s cubic-bezier(.2,.9,.2,1) 1.25s forwards}
#u-intro.go .ui-mark .a{animation:uiA .6s cubic-bezier(.2,.9,.2,1) 1.25s both}
#u-intro.go .ui-mark .b{animation:uiB .6s cubic-bezier(.2,.9,.2,1) 1.25s both}
#u-intro.go .ui-name::before{animation:uiG1 .5s steps(1) 1.55s 2}
#u-intro.go .ui-name::after{animation:uiG2 .5s steps(1) 1.58s 2}
#u-intro.go .ui-ok{animation:uiOk .35s steps(2) 2.15s forwards}
#u-intro.go .ui-bar span{animation:uiBar 1.1s cubic-bezier(.4,0,.2,1) .1s forwards}
#u-intro.out{animation:uiOut .42s cubic-bezier(.7,0,.2,1) forwards}
@keyframes uiMark{to{opacity:1;transform:none}}
@keyframes uiA{from{transform:translateX(-22px);opacity:0}to{transform:none;opacity:1}}
@keyframes uiB{from{transform:translateX(22px);opacity:0}to{transform:none;opacity:1}}
@keyframes uiG1{0%{opacity:.9;transform:translate(-4px,1px);clip-path:inset(12% 0 52% 0)}50%{opacity:.9;transform:translate(3px,-1px);clip-path:inset(58% 0 10% 0)}100%{opacity:0}}
@keyframes uiG2{0%{opacity:.8;transform:translate(4px,-1px);clip-path:inset(48% 0 22% 0)}50%{opacity:.8;transform:translate(-3px,1px);clip-path:inset(6% 0 70% 0)}100%{opacity:0}}
@keyframes uiOk{0%{opacity:0}50%{opacity:1;background:#00ff66;color:#001a08}100%{opacity:1}}
@keyframes uiBar{to{width:100%}}
@keyframes uiOut{0%{clip-path:inset(0 0 0 0);filter:none}40%{filter:brightness(1.8)}100%{clip-path:inset(50% 0 50% 0);filter:brightness(2)}}
@media (prefers-reduced-motion:reduce){#u-intro.out{animation:none;opacity:0;transition:opacity .3s}}`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
  const el = document.createElement("div"); el.id = "u-intro"; el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<canvas></canvas><div class="ui-core">
      <div class="ui-log"><div></div><div></div><div></div></div>
      <div class="ui-bar"><span></span></div>
      <div class="ui-mark"><svg viewBox="0 0 32 32"><circle class="a" cx="12" cy="16" r="7"/><circle class="b" cx="20" cy="16" r="7"/></svg><div class="ui-name">UNISON</div></div>
      <div class="ui-ok">ACCESS GRANTED</div></div><div class="ui-skip">TAP TO SKIP</div>`;
  const mount = () => { (document.body || document.documentElement).appendChild(el); };
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount, { once: true });

  let done = false;
  const finish = () => {
    if (done) return; done = true;
    el.classList.add("out");
    setTimeout(() => { el.remove(); st.remove(); }, 450);
  };
  el.addEventListener("click", finish);
  addEventListener("keydown", (e) => { if (e.key === "Escape" || e.key === "Enter") finish(); }, { once: true });
  if (calm) { el.querySelector(".ui-mark").style.opacity = 1; el.querySelector(".ui-mark").style.transform = "none"; setTimeout(finish, 700); return; }

  // typed log lines
  const lines = [["<b>&gt;</b> handshake", " <i>[ed25519]</i>"], ["<b>&gt;</b> decrypting session", " <i>[aes-256]</i>"], ["<b>&gt;</b> routing through unison core", " <i>[ok]</i>"]];
  const rows = el.querySelectorAll(".ui-log div");
  lines.forEach(([cmd, tag], i) => {
    const plain = cmd.replace(/<[^>]+>/g, "").replace("&gt;", ">");
    setTimeout(() => {
      let n = 0;
      const iv = setInterval(() => {
        n += 2;
        rows[i].innerHTML = "<b>&gt;</b>" + plain.slice(1, n).replace(/</g, "&lt;");
        if (n >= plain.length) { clearInterval(iv); rows[i].innerHTML = cmd + tag; }
      }, 16);
    }, 80 + i * 330);
  });
  requestAnimationFrame(() => el.classList.add("go"));

  // code rain
  const cv = el.querySelector("canvas"), ctx = cv.getContext("2d");
  const dpr = Math.min(devicePixelRatio || 1, 2), F = 15, GL = "01アイウエオカキクケコサシスセソ<>/{}[]#$%&*+=ABCDEF".split("");
  let W = innerWidth, H = innerHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const cols = Array.from({ length: Math.ceil(W / F) }, (_, i) => ({ x: i * F, y: Math.random() * -H * .6, v: 4 + Math.random() * 7 }));
  const t0 = performance.now();
  (function rain(t) {
    if (done) return;
    ctx.fillStyle = "rgba(1,3,2,.22)"; ctx.fillRect(0, 0, W, H);
    ctx.font = `${F - 2}px "IBM Plex Mono", monospace`;
    const fade = Math.max(0, 1 - Math.max(0, (t - t0) - 1300) / 900);   // rain thins out as the logo lands
    for (const c of cols) {
      c.y += c.v;
      if (c.y > H + 40) c.y = Math.random() * -80;
      ctx.fillStyle = `rgba(190,255,215,${.9 * fade})`; ctx.fillText(GL[(Math.random() * GL.length) | 0], c.x, c.y);
      ctx.fillStyle = `rgba(0,255,102,${.55 * fade})`; ctx.fillText(GL[(Math.random() * GL.length) | 0], c.x, c.y - F);
    }
    requestAnimationFrame(rain);
  })(t0);

  setTimeout(finish, 2600);   // + 0.42 s exit = about 3 seconds
})();
