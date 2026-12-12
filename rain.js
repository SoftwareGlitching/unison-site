/* UNISON backdrop: Matrix rain (katakana + code glyphs, a bright leading glyph and a fading green trail),
   the same rain as the owner's hacker-terminal-site. Written for UNISON: no network, no input reading.
   Uses <canvas id="rain"> if the page has one, otherwise adds it. Pauses when the tab is hidden or a project
   runs full screen, and draws one still frame for people who prefer reduced motion. */
(function(){
  var c = document.getElementById('rain');
  if(!c){ c = document.createElement('canvas'); c.id = 'rain'; c.setAttribute('aria-hidden', 'true'); document.body.insertBefore(c, document.body.firstChild); }
  var x = c.getContext('2d'); if(!x) return;
  var G = 'アィウェオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン' +
          'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ' + '0123456789<>/\\|{}[]#$%&*+=;:';
  var PHONE = window.matchMedia && matchMedia('(hover:none),(pointer:coarse)').matches;
  var FS = 16, SPEED = PHONE ? 66 : 42, DENSITY = 0.9, FADE = 0.08, COLOR = '#00ff41', HEAD = '#d6ffe0';
  var w = 0, h = 0, drops = [], last = 0;
  var glyph = function(){ return G.charAt((Math.random() * G.length) | 0); };
  function size(){
    var d = PHONE ? 1 : Math.min(window.devicePixelRatio || 1, 2);   // phones: 1x canvas (a quarter of the pixels), it's a blurry backdrop anyway
    w = innerWidth; h = innerHeight; c.width = w * d; c.height = h * d; x.setTransform(d, 0, 0, d, 0, 0);
    x.textBaseline = 'top'; x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
    var n = Math.max(1, Math.floor(w / FS * DENSITY));
    drops = []; for(var i = 0; i < n; i++) drops.push({ y: Math.random() * -60, s: 0.6 + Math.random() * 1.1 });
  }
  function draw(){
    x.font = FS + 'px "JetBrains Mono", monospace';
    x.fillStyle = 'rgba(0,0,0,' + FADE + ')'; x.fillRect(0, 0, w, h);
    var step = w / drops.length;
    for(var i = 0; i < drops.length; i++){
      var d = drops[i], px = i * step, py = d.y * FS;
      x.fillStyle = HEAD; x.fillText(glyph(), px, py);
      x.fillStyle = COLOR; x.fillText(glyph(), px, py - FS);
      d.y += d.s;
      if(py > h && Math.random() > 0.976){ d.y = Math.random() * -20; d.s = 0.6 + Math.random() * 1.1; }
    }
  }
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var t0; addEventListener('resize', function(){ clearTimeout(t0); t0 = setTimeout(size, 120); });
  size();
  if(still){ for(var k = 0; k < 80; k++) draw(); return; }
  (function frame(t){
    requestAnimationFrame(frame);
    if(document.hidden || (document.body && document.body.classList.contains('pv-open')) || t - last < SPEED) return;
    last = t; draw();
  })(0);
})();
