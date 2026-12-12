/* UNISON project checks: run on every project the builder writes, before the zip goes out.
   The model writes one file per request, so files can disagree with each other: an import of a name the other
   file never exports, a wrong relative path, a script loaded the wrong way, broken JSON, a syntax error.
   These checks find all of that without running any of the code, fix what can be fixed safely by itself,
   and hand the rest back to the builder as a precise list for the model to repair.
   Works in the browser (window.UBuild) and in Node (module.exports) so it can be tested. */
(function(root){
'use strict';

function clean(p){
  p = String(p || '').replace(/\\/g, '/').replace(/^\.?\/+/, '');
  const out = [];
  for(const s of p.split('/')){ if(!s || s === '.') continue; if(s === '..'){ if(!out.length) return ''; out.pop(); continue; } out.push(s); }
  return out.join('/');
}
const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';
function resolveRef(from, ref){ ref = String(ref).split(/[?#]/)[0]; if(!ref) return ''; return clean(ref.startsWith('/') ? ref : dirOf(from) + ref); }
// the relative path to write in `from` so it points at `to`
function relRef(from, to){
  const a = from.split('/').slice(0, -1), b = to.split('/');
  while(a.length && b.length > 1 && a[0] === b[0]){ a.shift(); b.shift(); }
  const r = '../'.repeat(a.length) + b.join('/');
  return r.startsWith('.') ? r : './' + r;
}
function findFile(files, full){
  for(const c of [full, full + '.js', full + '.mjs', full + '.jsx', full + '.ts', full + '.tsx', full + '/index.js']) if(files.has(c)) return c;
  return '';
}
const isJS = p => /\.(m?js|cjs)$/i.test(p);
const isHTML = p => /\.html?$/i.test(p);
const isModuleSrc = src => /^[ \t]*(import[\s{*"']|export[\s{*])/m.test(stripComments(src));

// comments and strings would confuse the regexes; blank them but keep line structure
function stripComments(src){
  return String(src).replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1');
}

function jsExportList(src){
  const s = stripComments(src), names = [];
  for(const m of s.matchAll(/^[ \t]*export\s+(?:default\s+)?(?:async\s+)?(?:class|function\s*\*?|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) names.push(m[1]);
  for(const m of s.matchAll(/^[ \t]*export\s+(?:const|let|var)\s*[{[]([^}\]]*)[}\]]/gm))
    m[1].split(',').forEach(x => { x = x.split('=')[0].trim(); if(x) names.push(x.split(':').pop().trim()); });
  for(const m of s.matchAll(/^[ \t]*export\s*\{([^}]*)\}/gm))
    m[1].split(',').forEach(x => { x = x.trim(); if(x) names.push(x.split(/\s+as\s+/).pop().trim()); });
  const defs = (s.match(/^[ \t]*export\s+default\b/gm) || []).length;
  for(let i = 0; i < defs; i++) names.push('default');
  return names;
}
function jsExports(src){
  const names = new Set(jsExportList(src));
  if(/^[ \t]*export\s*\*\s*from/m.test(stripComments(src))) names.add('*');
  return names;
}
function jsImports(src){
  const s = stripComments(src), out = [];
  for(const m of s.matchAll(/^[ \t]*import\s+([\w$\s{},*]+?)\s+from\s*["']([^"']+)["'][ \t]*;?/gm)){
    const spec = m[1], names = [];
    const b = spec.match(/\{([^}]*)\}/);
    if(b) b[1].split(',').forEach(n => { n = n.trim().split(/\s+as\s+/)[0].trim(); if(n) names.push(n); });
    const locals = [];
    if(b) b[1].split(',').forEach(n => { n = n.trim(); if(n) locals.push(n.split(/\s+as\s+/).pop().trim()); });
    const dm = spec.match(/^\s*([A-Za-z_$][\w$]*)\s*(,|$)/); if(dm){ names.push('default'); locals.push(dm[1]); }
    const ns = spec.match(/\*\s*as\s+([A-Za-z_$][\w$]*)/); if(ns) locals.push(ns[1]);
    out.push({ ref: m[2], names, locals, stmt: m[0] });
  }
  for(const m of s.matchAll(/^[ \t]*import\s*["']([^"']+)["'][ \t]*;?/gm)) out.push({ ref: m[1], names: [], stmt: m[0] });
  for(const m of s.matchAll(/^[ \t]*export\s*(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*["']([^"']+)["'][ \t]*;?/gm)) out.push({ ref: m[1], names: [], stmt: m[0], reexport: true });
  return out;
}

// Syntax check without running anything: the code is only compiled, never called.
let AsyncFn = null; try{ AsyncFn = Object.getPrototypeOf(async function(){}).constructor; }catch(e){}
function jsSyntax(src, mod){
  if(!AsyncFn) return '';
  let s = String(src).replace(/^#![^\n]*/, '');
  if(mod){
    for(const im of jsImports(s)) s = s.split(im.stmt).join(im.stmt.replace(/[^\n]/g, ' '));
    s = s.replace(/^([ \t]*)export\s+default\s+(?=(async\s+)?(class|function)\s*\*?\s*[A-Za-z_$])/gm, '$1')
         .replace(/^([ \t]*)export\s+default\b/gm, '$1const __default__ =')
         .replace(/^([ \t]*)export\s*\{[^}]*\}\s*;?/gm, m => m.replace(/[^\n]/g, ' '))
         .replace(/^([ \t]*)export\s+(?=(async\s+)?(class|function|const|let|var)\b)/gm, '$1')
         .replace(/\bimport\.meta\b/g, '({})');
  }
  try{ new AsyncFn((mod ? '"use strict";' : '') + s); return ''; }
  catch(e){ return e && e.name === 'SyntaxError' ? String(e.message).slice(0, 160) : ''; }
}

// A short "API card" for a file: what other files can use from it. Fits many files into one prompt.
function apiSummary(path, src){
  if(isJS(path) || /\.(ts|tsx|jsx)$/i.test(path)){
    const out = [], lines = stripComments(src).split('\n');
    for(const ln of lines){
      const t = ln.trim(); if(!t) continue;
      if(/^export\b/.test(t) || /^(async\s+)?function\s*\*?\s*[\w$]+\s*\(/.test(t) || /^class\s+[\w$]+/.test(t) || /^window\.[\w$]+\s*=/.test(t)) out.push(t.replace(/\s*\{\s*$/, '').slice(0, 170));
      else if(/^\s{1,6}(static\s+)?(async\s+)?(get\s+|set\s+)?(#?[A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{\s*$/.test(ln) && !/^(if|for|while|switch|catch|function|return|else)\b/.test(t)) out.push('    ' + t.replace(/\s*\{\s*$/, '').slice(0, 150));
    }
    return out.slice(0, 140).join('\n');
  }
  if(isHTML(path)){
    const ids = [...String(src).matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]);
    const scripts = [...String(src).matchAll(/<script\b[^>]*>/gi)].map(m => m[0]);
    return (ids.length ? 'element ids: ' + ids.slice(0, 150).join(', ') + '\n' : '') + scripts.join('\n');
  }
  if(/\.json$/i.test(path)){
    try{ const j = JSON.parse(src); const shape = (v, d) => Array.isArray(v) ? '[' + (v.length ? shape(v[0], d + 1) : '') + ', …' + v.length + ']' : v && typeof v === 'object' ? (d > 2 ? '{…}' : '{' + Object.keys(v).slice(0, 14).map(k => k + ':' + shape(v[k], d + 1)).join(', ') + '}') : typeof v; return 'shape: ' + shape(j, 0); }
    catch(e){ return ''; }
  }
  return '';
}

/* ---------- the checks ---------- */
function checkProject(filesIn){
  const files = filesIn instanceof Map ? filesIn : new Map(Object.entries(filesIn));
  const issues = new Map(), missing = new Map();
  const add = (p, t) => { if(!issues.has(p)) issues.set(p, []); const a = issues.get(p); if(!a.includes(t) && a.length < 30) a.push(t); };
  const paths = [...files.keys()];
  const byBase = base => paths.filter(q => q.split('/').pop() === base);
  const all = [...files.values()].join('\n');

  for(const [p, t] of files){
    if(/\.json$/i.test(p)){
      try{ JSON.parse(t); }catch(e){ add(p, 'is not valid JSON (' + String(e.message).slice(0, 90) + '). It must contain only the JSON data, nothing else.'); }
      continue;
    }
    if(!isJS(p)) continue;
    const mod = isModuleSrc(t);
    const err = jsSyntax(t, mod); if(err) add(p, 'has a syntax error: ' + err);
    if(!mod) continue;
    const seen = new Set(), dup = new Set(); for(const n of jsExportList(t)){ if(seen.has(n)) dup.add(n); seen.add(n); }
    if(dup.size) add(p, 'exports ' + [...dup].map(n => n === 'default' ? 'default' : '"' + n + '"').join(', ') + ' more than once (a module may export each name only once)');
    const top = new Set([...stripComments(t).matchAll(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:class|function\s*\*?|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]));
    for(const im of jsImports(t)) for(const l of (im.locals || [])) if(top.has(l)) add(p, 'imports "' + l + '" from ' + im.ref + ' and also declares its own "' + l + '": rename one of them');
    for(const im of jsImports(t)){
      if(!/^\.{0,2}\//.test(im.ref)) continue;                      // a package or a URL
      const full = resolveRef(p, im.ref), hit = findFile(files, full);
      if(!hit){
        const alt = byBase(full.split('/').pop());
        if(alt.length === 1) add(p, 'imports "' + im.ref + '", but that file is ' + alt[0] + ': the path must be "' + relRef(p, alt[0]) + '"');
        else { add(p, 'imports "' + im.ref + '" (' + full + '), which does not exist in the project');
          if(/\.(m?js)$/i.test(full)){ if(!missing.has(full)) missing.set(full, new Map()); for(const n of im.names) missing.get(full).set(n, p); } }
        continue;
      }
      if(/\.json$/i.test(hit)){ add(p, 'imports the JSON file ' + hit + ' with import, which browsers refuse: load it with fetch() instead'); continue; }
      if(!isJS(hit)) continue;
      const ex = jsExports(files.get(hit)); if(ex.has('*')) continue;
      const bad = im.names.filter(n => !ex.has(n));
      if(bad.length) add(p, 'imports ' + bad.map(n => n === 'default' ? 'a default export' : n).join(', ') + ' from ' + hit + ', but ' + hit + ' only exports: ' + ([...ex].join(', ') || 'nothing') + '. Use those names (and their real methods), or ' + hit + ' must export them.');
    }
  }

  for(const p of paths.filter(isHTML)){
    const t = files.get(p);
    for(const m of t.matchAll(/<script\b([^>]*?)\bsrc=["']([^"']+)["'][^>]*>/gi)){
      const ref = m[2]; if(/^([a-z]+:)?\/\//i.test(ref) || /^data:/i.test(ref)) continue;
      const full = resolveRef(p, ref), hit = findFile(files, full);
      if(!hit){ const alt = byBase(full.split('/').pop());
        add(p, 'loads <script src="' + ref + '">, but ' + (alt.length === 1 ? 'that file is ' + alt[0] + ' (src="' + relRef(p, alt[0]).replace(/^\.\//, '') + '")' : 'there is no ' + full)); continue; }
      const typed = /\btype=["']module["']/i.test(m[1]);
      if(isModuleSrc(files.get(hit)) && !typed) add(p, 'loads ' + ref + ' as a plain script, but it uses import/export, so it must be <script type="module" src="' + ref + '">');
    }
    for(const m of t.matchAll(/<link\b[^>]*?\bhref=["']([^"']+)["'][^>]*>/gi)){
      const ref = m[1]; if(!/stylesheet|manifest/i.test(m[0]) || /^([a-z]+:)?\/\//i.test(ref) || /^data:/i.test(ref)) continue;
      const full = resolveRef(p, ref); if(!files.has(full)){ const alt = byBase(full.split('/').pop()); add(p, 'links "' + ref + '", but ' + (alt.length === 1 ? 'that file is ' + alt[0] : 'there is no ' + full)); }
    }
  }

  // element ids scripts look up that no page or script ever gives to an element
  const pages = paths.filter(isHTML);
  if(pages.length){
    const lost = new Map();
    for(const [p, t] of files){ if(!isJS(p)) continue;
      for(const m of stripComments(t).matchAll(/getElementById\(\s*["']([\w-]+)["']\s*\)|querySelector(?:All)?\(\s*["']#([\w-]+)["']\s*\)/g)){
        const id = m[1] || m[2];
        const made = new RegExp('\\bid\\s*[=:]\\s*\\\\?["\'`]' + id.replace(/-/g, '\\-') + '\\\\?["\'`]|\\.id\\s*=\\s*["\'`]' + id.replace(/-/g, '\\-') + '["\'`]|setAttribute\\(\\s*["\']id["\']\\s*,\\s*["\']' + id.replace(/-/g, '\\-')).test(all);
        if(!made){ if(!lost.has(id)) lost.set(id, p); }
      } }
    if(lost.size){ const ids = [...lost.keys()];
      add(pages.find(x => /(^|\/)index\.html?$/i.test(x)) || pages[0], 'is missing elements the scripts use: ' + ids.slice(0, 40).map(i => 'id="' + i + '" (used in ' + lost.get(i) + ')').join(', ')); }
  }

  // classes a script switches on and off that no stylesheet ever styles: the classic "menu button does nothing"
  const cssText = [...files].filter(([p]) => /\.(css|scss)$/i.test(p)).map(([, t]) => t).join('\n') +
    [...files].filter(([p]) => isHTML(p)).map(([, t]) => (t.match(/<style[^>]*>[\s\S]*?<\/style>/gi) || []).join('\n')).join('\n');
  const cssLib = [...files].some(([p, t]) => isHTML(p) && /tailwind|bootstrap|bulma|foundation|materialize|daisyui|uikit|pico\.css|animate\.css/i.test(t));
  if(cssText.trim() && !cssLib){
    const styled = new Set([...cssText.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(m => m[1]));
    for(const [p, t] of files){ if(!isJS(p)) continue;
      const src = stripComments(t), toggled = new Set();
      for(const m of src.matchAll(/classList\.(?:add|toggle|replace)\(([^)]*)\)/g)) for(const q of m[1].matchAll(/["'`]([A-Za-z_][\w-]*)["'`]/g)) toggled.add(q[1]);
      const unstyled = [...toggled].filter(cl => !styled.has(cl) && !new RegExp('(querySelector(All)?\\([^)]*\\.' + cl + '\\b|classList\\.contains\\(\\s*["\'`]' + cl + '["\'`]|getElementsByClassName\\(\\s*["\'`]' + cl + '\\b|matches\\([^)]*\\.' + cl + '\\b|closest\\([^)]*\\.' + cl + '\\b)').test(all));
      if(unstyled.length) add(p, 'adds or toggles the class' + (unstyled.length > 1 ? 'es ' : ' ') + unstyled.map(x => '"' + x + '"').join(', ') +
        ', but no CSS rule styles ' + (unstyled.length > 1 ? 'them' : 'it') + ', so nothing changes on screen (a menu that never opens, a panel that never shows). Use the class names the CSS really styles, or add the CSS rules for these.');
    }
  }
  // an element that starts with a class whose CSS is display:none, shown by the scripts only with style.display:
  // style.display can't beat a display:none class (above all one with !important), so that screen never appears
  if(cssText.trim()){
    const noneCls = new Set([...cssText.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|[}\s,])\.([A-Za-z_][\w-]*)\s*\{[^}]*display\s*:\s*none/g)].map(m => m[1]));
    const jsAll = [...files].filter(([p]) => isJS(p)).map(([, t]) => stripComments(t)).join('\n') +
      [...files].filter(([p]) => isHTML(p)).map(([, t]) => (t.match(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi) || []).join('\n')).join('\n');
    if(noneCls.size && /\.style\.display\s*=/.test(jsAll)){
      const stuck = [];
      for(const [p, t] of files){ if(!isHTML(p)) continue;
        for(const m of t.matchAll(/<(\w+)\b[^>]*\bid=["']([\w-]+)["'][^>]*>/g)){
          const cls = (m[0].match(/\bclass=["']([^"']*)["']/) || [, ''])[1].split(/\s+/).filter(c => noneCls.has(c));
          const id = m[2];
          for(const c of cls){
            const removed = new RegExp('classList\\.(remove|toggle|replace)\\([^)]*["\'`]' + c + '["\'`]|className\\.replace\\([^)]*' + c + '|' + id + '[^;\\n]{0,80}(className\\s*=|setAttribute\\(\\s*["\']class)').test(jsAll);
            if(!removed && new RegExp('["\'`#]' + id + '["\'`]').test(jsAll)) stuck.push({ id, c });
          } } }
      if(stuck.length){
        const hits = ([p, t]) => isJS(p) ? (t.match(/\.style\.display\s*=/g) || []).length + stuck.filter(x => t.includes(x.id)).length * 2 : -1;
        const jsFile = ([...files].sort((a, b) => hits(b) - hits(a))[0] || [])[0];
        if(jsFile) add(jsFile, 'shows and hides screens with style.display, but ' + stuck.slice(0, 8).map(x => '#' + x.id + ' starts with class "' + x.c + '"').join(', ') +
          ', and the CSS makes that class display:none, which style.display cannot override. Those screens never appear (for example a title screen that never shows, leaving a blank page). ' +
          'Show and hide them with classList.remove("' + stuck[0].c + '") / classList.add("' + stuck[0].c + '") everywhere instead of style.display (or take the class off in the HTML), and use one method consistently.');
      }
    }
  }
  // errors silenced on purpose: empty catch blocks around calls into other files hide exactly the bugs that make a
  // game draw nothing (a 'world.draw' that doesn't exist fails quietly every frame), and inline "compatibility
  // bridges" in the page that rename other files' functions mean the files never agreed in the first place
  for(const [p, t] of files){
    if(isJS(p)){ const src = stripComments(t); let n = 0;   // browser features that may be missing (sound, storage, vibration…) are fair to try quietly
      for(const m of src.matchAll(/catch\s*(\(\s*\w*\s*\))?\s*\{\s*\}/g)) if(!/localStorage|sessionStorage|AudioContext|\.resume\(|\.suspend\(|vibrate|Fullscreen|orientation\.lock|\.play\(|JSON\.parse|removeEventListener|setPointerCapture|releasePointerCapture/.test(src.slice(Math.max(0, m.index - 220), m.index))) n++;
      if(n >= 5) add(p, 'silences errors with ' + n + ' empty catch blocks (catch(e){}), so calls that fail (a method another file does not have, a wrong name) do nothing instead of showing an error. Remove those try/catch wrappers, call the other files\' real functions by their exact names, and let real errors show.'); }
    if(isHTML(p)){ for(const m of t.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)){
      const body = m[1]; if(body.split('\n').length > 25 && /compatib|bridge|shim|alias|polyfill for|contract names|missing (contract|global)/i.test(body))
        add(p, 'contains an inline "compatibility bridge" script (' + body.split('\n').length + ' lines) that renames or fakes other files\' functions. Remove it and fix the scripts themselves so they use each other\'s real names; the bridge only hides that the files disagree.'); } }
  }
  // scripts the page loads that only export functions and never run them ("export function init(){…}" and no call)
  const allJS = [...files].filter(([p]) => isJS(p)).map(([, t]) => stripComments(t)).join('\n');
  const importedNames = new Set(); for(const [p, t] of files) if(isJS(p)) for(const im of jsImports(t)) (im.names || []).forEach(n => importedNames.add(n));
  const entries = new Set();
  for(const [p, t] of files) if(isHTML(p)) for(const m of t.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)){ const hit = findFile(files, resolveRef(p, m[1])); if(hit) entries.add(hit); }
  for(const ep of entries){
    const src = stripComments(files.get(ep) || ''), fnNames = [...src.matchAll(/^[ \t]*export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
    const dead = fnNames.filter(n => !importedNames.has(n) && !new RegExp('(^|[^\\w$.])' + n.replace(/\$/g, '\\$') + '\\s*\\(', 'm').test(allJS.replace(new RegExp('function\\s*\\*?\\s*' + n.replace(/\$/g, '\\$') + '\\s*\\(', 'g'), '')) &&
      !new RegExp('(addEventListener\\([^)]*|=\\s*|\\(\\s*)' + n.replace(/\$/g, '\\$') + '\\b').test(allJS));
    if(dead.length && dead.length === fnNames.length) add(ep, 'the page loads this script, but it only defines ' + dead.map(n => n + '()').join(', ') + ' and never calls ' + (dead.length > 1 ? 'them' : 'it') +
      ', so nothing on the page starts (no animations, menu, buttons or forms). Call it when the page is ready, for example at the end of the file: ' + dead[0] + '();');
  }
  // buttons nothing listens to: no onclick, and no script refers to their id, classes, data attributes or their section
  for(const [p, t] of files){ if(!isHTML(p)) continue;
    const html = t.replace(/<script\b[\s\S]*?<\/script>/gi, m => ' '.repeat(m.length));
    const inline = [...t.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).join('\n');
    const js = allJS + '\n' + stripComments(inline);
    if(/querySelectorAll\(\s*["'`]button["'`]|getElementsByTagName\(\s*["'`]button/i.test(js)) continue;
    const dead = [];
    for(const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)){
      const attrs = m[1], label = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'a button';
      if(/\bon(click|pointerdown|touchstart)\s*=/i.test(attrs)) continue;
      if(/\btype=["']submit["']/i.test(attrs) || (!/\btype=/i.test(attrs) && /<form\b(?:(?!<\/form>)[\s\S])*$/i.test(html.slice(0, m.index)))) continue;   // a form's submit button
      const id = (attrs.match(/\bid=["']([^"']+)["']/i) || [])[1], classes = ((attrs.match(/\bclass=["']([^"']+)["']/i) || [])[1] || '').split(/\s+/).filter(Boolean);
      const datas = [...attrs.matchAll(/\b(data-[\w-]+)/gi)].map(x => x[1]);
      const has = w => new RegExp('[#."\'`\\[\\s]' + w.replace(/[-]/g, '\\-') + '\\b').test(js) || js.includes("'" + w + "'") || js.includes('"' + w + '"');
      if((id && has(id)) || datas.some(d => js.includes(d) || js.includes(d.slice(5).replace(/-(\w)/g, (a, c) => c.toUpperCase()))) ||
         classes.filter(c => !/^(btn|button|primary|secondary|ghost|large|small|active)$/i.test(c) && !/^btn-/i.test(c)).some(has)) continue;
      const before = html.slice(Math.max(0, m.index - 2500), m.index), ctr = [...before.matchAll(/<(?:section|div|form|article|nav)\b[^>]*\b(?:id|class)=["']([^"']+)["']/gi)].pop();
      if(ctr && ctr[1].split(/\s+/).some(w => has(w)) && /button|querySelector/.test(js)) continue;
      dead.push('"' + label + '"');
    }
    if(dead.length) add(p, 'these buttons do nothing because no script listens to them: ' + dead.slice(0, 6).join(', ') + '. Give each one a real working action in the scripts (and an id to find it by).');
  }
  const list = []; for(const [p, a] of issues) list.push({ path: p, problems: a });
  return { ok: !list.length, issues: list, missing: [...missing].map(([path, names]) => ({ path, names: [...names.keys()], usedBy: [...new Set(names.values())] })) };
}

// Fixes that are safe to make without the model: wrong relative paths to a file that exists under another
// folder, and module scripts loaded without type="module". Returns the list of changes made.
function autoFix(files){
  const changes = [], paths = [...files.keys()];
  const byBase = base => paths.filter(q => q.split('/').pop() === base);
  for(const [p, t0] of [...files]){
    let t = t0;
    if(isJS(p) && isModuleSrc(t)){
      for(const im of jsImports(t)){
        if(!/^\.{0,2}\//.test(im.ref)) continue;
        const full = resolveRef(p, im.ref); if(findFile(files, full)) continue;
        const alt = byBase(full.split('/').pop()); if(alt.length !== 1) continue;
        const nr = relRef(p, alt[0]); const stmt = im.stmt.replace(im.ref, nr);
        if(t.includes(im.stmt)){ t = t.split(im.stmt).join(stmt); changes.push(p + ': import path "' + im.ref + '" → "' + nr + '"'); }
      }
    }
    if(isHTML(p)){
      t = t.replace(/<script\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>/gi, (tag, a, ref, b) => {
        if(/^([a-z]+:)?\/\//i.test(ref) || /^data:/i.test(ref)) return tag;
        let full = resolveRef(p, ref), hit = findFile(files, full), nref = ref;
        if(!hit){ const alt = byBase(full.split('/').pop()); if(alt.length === 1){ hit = alt[0]; nref = relRef(p, hit).replace(/^\.\//, ''); changes.push(p + ': script src "' + ref + '" → "' + nref + '"'); } else return tag; }
        let out = tag.replace(ref, nref);
        if(isModuleSrc(files.get(hit)) && !/\btype=["']module["']/i.test(tag)){ out = out.replace(/\btype=["'][^"']*["']\s*/i, '').replace(/^<script\b/i, '<script type="module"'); changes.push(p + ': ' + nref + ' now loads as type="module"'); }
        return out;
      });
      // a module that another module already imports doesn't need its own tag (it would load the same module twice in order)
      const imported = new Set();
      for(const [q, s] of files) if(isJS(q) && isModuleSrc(s)) for(const im of jsImports(s)){ if(/^\.{0,2}\//.test(im.ref)){ const h = findFile(files, resolveRef(q, im.ref)); if(h) imported.add(h); } }
      t = t.replace(/[ \t]*<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>[ \t]*\n?/gi, (tag, ref) => {
        const h = findFile(files, resolveRef(p, ref)); if(h && imported.has(h)){ changes.push(p + ': removed the extra tag for ' + h + ' (it is imported by another module)'); return ''; } return tag; });
    }
    if(t !== t0) files.set(p, t);
  }
  return changes;
}

// Which order to write files in: the files others depend on first, pages last.
function writeOrder(plan){
  const fl = plan.files, idx = new Map(fl.map((f, i) => [f.path, i])), seen = new Set(), out = [];
  const visit = (f, depth) => { if(seen.has(f.path) || depth > 60) return; seen.add(f.path);
    for(const u of (f.uses || [])){ const d = fl[idx.get(u.from)]; if(d) visit(d, depth + 1); }
    out.push(f); };
  const rank = f => /\.json$/i.test(f.path) ? 0 : /\.(css|scss)$/i.test(f.path) ? 1 : isHTML(f.path) ? 3 : /readme\.md$/i.test(f.path) ? 4 : 2;
  [...fl].sort((a, b) => rank(a) - rank(b)).forEach(f => { if(!isHTML(f.path) && !/readme\.md$/i.test(f.path)) visit(f, 0); });
  fl.filter(f => !seen.has(f.path)).sort((a, b) => rank(a) - rank(b)).forEach(f => visit(f, 0));
  return out;
}
// the contract text every file is written against
function contractText(plan){
  return plan.files.map(f => {
    let s = '- ' + f.path + ': ' + (f.purpose || '');
    if(f.exports && f.exports.length) s += '\n    exports: ' + f.exports.join('; ');
    if(f.uses && f.uses.length) s += '\n    uses: ' + f.uses.map(u => (u.names || []).join(', ') + ' from ' + u.from).join('; ');
    if(f.ids && f.ids.length) s += '\n    element ids: ' + f.ids.join(', ');
    return s;
  }).join('\n');
}
// tidy the plan the model returned: paths cleaned, exports/uses/ids kept only in the expected shapes
function normalizePlan(plan, maxFiles, cleanPath){
  const cp = cleanPath || clean;
  plan.files = (plan.files || []).map(f => ({
    path: cp(f.path || ''), purpose: String(f.purpose || '').slice(0, 300),
    exports: Array.isArray(f.exports) ? f.exports.map(x => String(x).slice(0, 160)).slice(0, 40) : [],
    uses: Array.isArray(f.uses) ? f.uses.filter(u => u && u.from).map(u => ({ from: cp(String(u.from)), names: Array.isArray(u.names) ? u.names.map(String).slice(0, 40) : [] })).slice(0, 20) : [],
    ids: Array.isArray(f.ids) ? f.ids.map(String).slice(0, 80) : []
  })).filter(f => f.path).slice(0, maxFiles);
  const have = new Set(plan.files.map(f => f.path));
  for(const f of plan.files) f.uses = f.uses.filter(u => have.has(u.from) && u.from !== f.path);
  return plan;
}


// ---------------------------------------------------------------------------------------------------------
// Run it: load the finished web project in a locked-down hidden frame (its own blank origin: it can't see
// UNISON, your key or your storage, and it can't navigate, open windows or submit forms), press a few keys and
// buttons like a player would, and collect every error it throws. Static checks can't see "x is undefined" or
// "cannot read properties of null": this does, and the builder sends each one back to be fixed.
// Resolves to { ran:false } when there's no page to open (a server, Python, a bundler project).
const VBASE = 'https://unison.virtual/';
const svgData = t => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t);
// Light mode for phones: the effects that use the most graphics memory on iPhone (background blur, filters,
// blend modes, permanent GPU layers). The hidden run check always uses it; run it uses it after a crash.
const LITE_CSS = '<style id="ub-lite">*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;mix-blend-mode:normal!important;will-change:auto!important}' +
  '*:not(canvas):not(img):not(video):not(svg){filter:none!important}</style>';
// The project as one self-contained page: CSS and plain scripts inlined, modules served from an import map, and
// fetch() of the project's own JSON/text files answered from memory. Null when there's no page to open.
function bundlePage(filesIn, diag){
  const files = filesIn instanceof Map ? filesIn : new Map(Object.entries(filesIn));
  const paths = [...files.keys()];
  if(paths.some(p => /(^|\/)(vite|webpack|rollup)\.config|\.(jsx|tsx|ts|vue|svelte)$/i.test(p))) return null;
  const pages = paths.filter(isHTML).sort((a, b) => (/(^|\/)index\.html?$/i.test(b) - /(^|\/)index\.html?$/i.test(a)) || a.split('/').length - b.split('/').length);
  const entry = pages[0]; if(!entry) return null;
  const dir = dirOf(entry);
  const absRef = (from, ref) => { const hit = findFile(files, resolveRef(from, ref)); return VBASE + (hit || resolveRef(from, ref)); };
  const fixImports = (from, src) => src.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"']+)\2/g, (all, a, q, ref) => a + q + absRef(from, ref) + q);
  const imap = {};
  for(const [p, t] of files){
    if(!isJS(p) || !isModuleSrc(t)) continue;
    imap[VBASE + p] = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(fixImports(p, t) + '\n//# sourceURL=' + VBASE + p);
  }
  let html = files.get(entry);
  // Diagnose mode: every plain script (files and inline) runs as ONE program inside try/catch at the place of the
  // last one, so an error thrown while the page loads arrives with its real message and line even on browsers
  // that hide it ("Script error.") for pages in a sandbox. One program keeps the scripts' shared names working.
  const parts = []; let lastAt = -1, n = 0;
  html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (all, attrs, body) => {
    const src = (attrs.match(/\bsrc=["']([^"']+)["']/i) || [])[1];
    const type = ((attrs.match(/\btype=["']([^"']+)["']/i) || [])[1] || '').toLowerCase();
    if(type && !/^(text|application)\/(java|ecma)script$|^module$/.test(type)) return all;   // json, templates, importmaps
    if(src && (/^([a-z]+:)?\/\//i.test(src) || /^data:/i.test(src)))                         // a library from another site: let its errors through
      return /\bcrossorigin\b/i.test(attrs) || !/^(https?:)?\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|unpkg\.com|ajax\.googleapis\.com|code\.jquery\.com|esm\.sh|cdn\.skypack\.dev|cdn\.babylonjs\.com|cdn\.socket\.io)\//i.test(src)
        ? all : all.replace(/<script\b/i, '<script crossorigin="anonymous"');   // only hosts known to allow it, or the library wouldn't load
    const hit = src ? findFile(files, resolveRef(entry, src)) : null;
    if(src && !hit) return all;
    if(type === 'module'){
      if(hit) return '<script type="module">import(' + JSON.stringify(VBASE + hit) + ').catch(function(e){window.__ubRep&&__ubRep(e,"loading ' + hit + '")});<\/script>';   // import maps apply to imports, not to src
      return all;
    }
    const code = hit ? files.get(hit) : body, name = hit || entry + ' (inline script ' + (++n) + ')';
    if(diag){ parts.push({ name, path: hit || entry, code }); lastAt = parts.length; return '<!--ub-classic-' + parts.length + '-->'; }
    return '<script>' + code.replace(/<\/script/gi, '<\\/script') + (hit ? '\n//# sourceURL=' + VBASE + hit : '') + '\n<\/script>';
  });
  if(diag && parts.length){
    let line = 1, all = ''; const map = [];
    for(const pt of parts){ map.push([line, pt.name, pt.path]); all += pt.code + '\n;\n'; line += pt.code.split('\n').length + 1; }
    const runner = '<script>__ubDiag(' + JSON.stringify(all + '//# sourceURL=' + VBASE + '__all.js').replace(/</g, '\\u003c') + ',' + JSON.stringify(map).replace(/</g, '\\u003c') + ')<\/script>';
    html = html.replace(/<!--ub-classic-(\d+)-->/g, (m, k) => +k === lastAt ? runner : '');
  }
  // images and sounds of the project (data: addresses) put straight into the page and its CSS
  const binOf = (from, ref) => { if(/^([a-z]+:)?\/\//i.test(ref) || /^data:/i.test(ref)) return null; const p = resolveRef(from.split('#')[0], ref.split('#')[0]), v = files.get(p);
    if(typeof v === 'string' && /\.svg$/i.test(p) && v.slice(0, 5) !== 'data:') return svgData(v);
    return typeof v === 'string' && v.slice(0, 5) === 'data:' ? v : null; };
  const cssUrls = (from, css) => css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (all, q, ref) => { const d = binOf(from, ref); return d ? 'url("' + d + '")' : all; });
  html = html.replace(/<link\b[^>]*?\bhref=["']([^"']+)["'][^>]*>/gi, (all, ref) => {
    if(!/stylesheet/i.test(all) || /^([a-z]+:)?\/\//i.test(ref)) return all;
    const hit = resolveRef(entry, ref); return files.has(hit) ? '<style>' + cssUrls(hit, files.get(hit)).replace(/<\/style/gi, '<\\/style') + '</style>' : all;
  });
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (all, a, css, c) => a + cssUrls(entry, css) + c);
  html = html.replace(/(\s(?:src|poster|data-src)=)(["'])([^"']+)\2/gi, (all, a, q, ref) => { const d = binOf(entry, ref); return d ? a + q + d + q : all; });
  html = html.replace(/(<script\b[^>]*type=["']module["'][^>]*>)([\s\S]*?)(<\/script>)/gi, (all, a, body, c) => a + fixImports(entry, body) + c);
  const texts = {}; for(const [p, t] of files) if(!isJS(p) && !isHTML(p)) texts[p] = /\.svg$/i.test(p) && t.slice(0, 5) !== 'data:' ? svgData(t) : t;
  const head = '<base href="' + VBASE + dir + '">' +
    (Object.keys(imap).length ? '<script type="importmap">' + JSON.stringify({ imports: imap }).replace(/</g, '\\u003c') + '<\/script>' : '');
  return { html, entry, imap, texts, head, files };
}
// the script that goes first in the page: error reporting, in-memory storage (the sandbox has none), local fetch
function probeScript(tag, texts, mode, ms){
  return '<script>(function(){var B=' + JSON.stringify(VBASE) + ',T=' + JSON.stringify(tag) + ',M=' + JSON.stringify(mode) + ',F=' + JSON.stringify(texts).replace(/</g, '\\u003c') + ',E=[];' +
    'function nm(u){try{var d=decodeURIComponent(u),i=d.indexOf("sourceURL="+B);return i<0?"a module":d.slice(i+10+B.length).split(/[ \\n]/)[0]}catch(_){return"a module"}}' +
    // Things a real site can do but a sandboxed preview can't (offline service worker, cache storage, cookies,
    // history URLs): they get harmless stand-ins, and any error that is only about the sandbox is never reported,
    // because it isn't a bug in the project and "fixing" it would break the real site.
    'var ENV=/sandbox|allow-same-origin|SecurityError|operation is insecure|denied in this context|not allowed in this context|service ?worker|indexeddb|Failed to (register|update) a ServiceWorker|about:srcdoc/i;' +
    'function noop(){}function ok(v){return function(){return Promise.resolve(v)}}' +
    'var reg={scope:B,installing:null,waiting:null,active:null,navigationPreload:{enable:ok(),disable:ok()},unregister:ok(true),update:ok(),addEventListener:noop,removeEventListener:noop,showNotification:ok(),getNotifications:ok([])};' +
    'var swc={controller:null,ready:Promise.resolve(reg),register:ok(reg),getRegistration:ok(undefined),getRegistrations:ok([]),addEventListener:noop,removeEventListener:noop,startMessages:noop,oncontrollerchange:null,onmessage:null};' +
    'try{Object.defineProperty(navigator,"serviceWorker",{configurable:true,get:function(){return swc}})}catch(_){}' +
    'var cch={add:ok(),addAll:ok(),put:ok(),match:ok(undefined),matchAll:ok([]),keys:ok([]),delete:ok(true)};' +
    'try{caches.keys().catch(noop)}catch(_){try{Object.defineProperty(window,"caches",{configurable:true,value:{open:ok(cch),match:ok(undefined),keys:ok([]),has:ok(false),delete:ok(true)}})}catch(__){}}' +
    'try{document.cookie}catch(_){try{var ck={};Object.defineProperty(document,"cookie",{configurable:true,get:function(){return Object.keys(ck).map(function(k){return k+"="+ck[k]}).join("; ")},set:function(v){var kv=String(v).split(";")[0],i=kv.indexOf("=");if(i>0)ck[kv.slice(0,i).trim()]=kv.slice(i+1)}})}catch(__){}}' +
    '["pushState","replaceState"].forEach(function(n){var o=history[n];if(o)history[n]=function(){try{return o.apply(history,arguments)}catch(e){try{return o.call(history,arguments[0],arguments[1])}catch(_){}}}});' +
    'function add(o){if(E.length>=40)return;o.msg=String(o.msg).replace(new RegExp("data:text/javascript[^ ]*","g"),nm);if(ENV.test(o.msg))return;E.push(o);if(M==="preview")parent.postMessage({ub:T,err:o},"*")}' +
    'var last=0;function rep(e,w){try{if(e&&typeof e==="object"){if(e.__ub)return;try{Object.defineProperty(e,"__ub",{value:1})}catch(_){}}last=Date.now();' +
    'add({msg:(e&&e.name?e.name+": ":"")+String(e&&e.message||e)+(w?" (in "+w+")":""),stack:String(e&&e.stack||""),line:e&&(e.line||e.lineNumber)||0,file:String(e&&(e.sourceURL||e.fileName)||"")})}catch(_){}}window.__ubRep=rep;' +
    'function wrap(f,w){if(typeof f!=="function")return f;if(f.__ubw)return f.__ubw;var g=function(){try{return f.apply(this,arguments)}catch(e){rep(e,w);throw e}};try{Object.defineProperty(f,"__ubw",{value:g})}catch(_){}return g}' +
    '["setTimeout","setInterval"].forEach(function(n){var o=window[n];window[n]=function(f){var a=[].slice.call(arguments);a[0]=wrap(f,n==="setTimeout"?"a timer":"an interval");return o.apply(window,a)}});' +
    'if(window.requestAnimationFrame){var raf=window.requestAnimationFrame;window.requestAnimationFrame=function(f){return raf.call(window,wrap(f,"the animation loop"))}}' +
    'var ET=window.EventTarget&&EventTarget.prototype;if(ET){var ael=ET.addEventListener,rel=ET.removeEventListener;' +
    'ET.addEventListener=function(t,f,o){return ael.call(this,t,typeof f==="function"?wrap(f,"the "+t+" handler"):f,o)};' +
    'ET.removeEventListener=function(t,f,o){return rel.call(this,t,typeof f==="function"&&f.__ubw?f.__ubw:f,o)}}' +
    '[window.HTMLElement&&HTMLElement.prototype,window.Document&&Document.prototype,window].forEach(function(P){if(!P)return;["onclick","onkeydown","onkeyup","onmousedown","onmouseup","onmousemove","ontouchstart","ontouchend","ontouchmove","onpointerdown","onpointerup","onpointermove","oninput","onchange","onload","onresize"].forEach(function(k){' +
    'var d=Object.getOwnPropertyDescriptor(P,k);if(!d||!d.set||!d.configurable)return;Object.defineProperty(P,k,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(f){d.set.call(this,typeof f==="function"?wrap(f,"the "+k.slice(2)+" handler"):f)}})})});' +
    'window.__ubDiag=function(src,map){try{(0,eval)(src)}catch(e){var m=String(e.stack||"").match(/__all\\.js:(\\d+)/),ln=m?+m[1]:(e.line||e.lineNumber||0),at=map[0];for(var i=0;i<map.length;i++)if(map[i][0]<=ln)at=map[i];' +
    'last=Date.now();try{Object.defineProperty(e,"__ub",{value:1})}catch(_){}add({msg:(e&&e.name?e.name+": ":"")+String(e&&e.message||e)+" (while the page loads)",path:at[2],line:ln?ln-at[0]+1:0,where:at[1]})}};' +
    'addEventListener("error",function(e){var t=e.target;if(t&&t!==window&&t.tagName){if(t.tagName==="SCRIPT")add({msg:(t.src?"the script "+t.src.replace(B,""):"a module script")+" (or a file it imports) failed to load: an import or src path points to a file that is not in the project",file:(t.src||"").replace(B,"")});return}' +
    'if(e.error&&e.error.__ub)return;var ms=String(e.message||"error");if(/^(Uncaught )?Script error\\.?$/i.test(ms)||(!e.filename&&!e.lineno&&!e.error)){if(Date.now()-last<1500)return;add({msg:"Script error.",muted:true});return}' +
    'add({msg:ms,file:String(e.filename||""),line:e.lineno,stack:String(e.error&&e.error.stack||"")})},true);' +
    'addEventListener("unhandledrejection",function(e){var r=e.reason;if(r&&/^(NotAllowedError|NotSupportedError|AbortError)$/.test(r.name))return;if(r&&r.__ub)return;add({msg:"unhandled promise rejection: "+(r&&r.name?r.name+": ":"")+String(r&&r.message||r),stack:String(r&&r.stack||"")})});' +
    'var ce=console.error;console.error=function(){try{var a=[].slice.call(arguments);add({msg:"console.error: "+a.map(function(x){return x&&x.message?x.message:String(x)}).join(" ").slice(0,300),stack:String((a.find(function(x){return x&&x.stack})||{}).stack||"")})}catch(_){}try{ce.apply(console,arguments)}catch(_){}};' +
    'function mem(){var d={};return{getItem:function(k){return k in d?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}' +
    'try{localStorage.length}catch(_){try{Object.defineProperty(window,"localStorage",{configurable:true,value:mem()});Object.defineProperty(window,"sessionStorage",{configurable:true,value:mem()})}catch(__){}}' +
    'function mapU(u){try{var s=new URL(String(u),document.baseURI).href;if(s.indexOf(B)===0){var p=decodeURIComponent(s.slice(B.length).split(/[?#]/)[0]);if(typeof F[p]==="string"&&F[p].slice(0,5)==="data:")return F[p]}}catch(_){}return u}' +
    '[window.HTMLImageElement,window.HTMLMediaElement,window.HTMLSourceElement].forEach(function(C){if(!C)return;var d=Object.getOwnPropertyDescriptor(C.prototype,"src");if(!d||!d.set)return;Object.defineProperty(C.prototype,"src",{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){d.set.call(this,mapU(v))}})});' +
    'var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){return sa.call(this,n,/^(src|poster|href)$/i.test(n)?mapU(v):v)};' +
    'if(window.Audio){var OA=window.Audio;window.Audio=function(u){var a=new OA();if(u!==undefined)a.src=u;return a};window.Audio.prototype=OA.prototype}' +
    'var of=window.fetch;window.fetch=function(u,o){var s=new URL(String(u&&u.url||u),document.baseURI).href;if(s.indexOf(B)===0){var p=decodeURIComponent(s.slice(B.length).split(/[?#]/)[0]);if(typeof F[p]==="string"&&F[p].slice(0,5)==="data:")return of(F[p]);' +
    'return Promise.resolve(p in F?new Response(F[p],{status:200,headers:{"Content-Type":/\\.json$/i.test(p)?"application/json":"text/plain"}}):new Response("not found",{status:404}))}return of.apply(this,arguments)};' +
    'document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href")||"";if(/^javascript:/i.test(h))return;' +
    'if(h.charAt(0)==="#"){setTimeout(function(){if(e.defaultPrevented&&e.__ubSeen)return;var id=decodeURIComponent(h.slice(1)),t=id?(document.getElementById(id)||document.getElementsByName(id)[0]):document.body;' +
    'if(t&&t.scrollIntoView)t.scrollIntoView({behavior:"smooth",block:"start"});var old=location.href;try{history.pushState(null,"","#"+id)}catch(_){}try{window.dispatchEvent(new HashChangeEvent("hashchange",{oldURL:old,newURL:location.href}))}catch(_){}},0);e.preventDefault();return}' +
    'e.preventDefault()},true);' +
    (mode === 'check-quiet' ? 'setTimeout(function(){parent.postMessage({ub:T,errs:E},"*")},' + Math.max(1200, (ms || 2500) - 500) + ');' : '') +
    (mode === 'check' ?
    // a page that shows NOTHING after loading (no visible text or buttons, the canvas one flat colour) is broken even
    // with no errors: usually a screen shown with style.display while a CSS class still keeps it display:none
    'setTimeout(function(){try{var vis=function(e){var r=e.getBoundingClientRect();if(r.width<2||r.height<2)return false;var s=getComputedStyle(e);return s.visibility!=="hidden"&&+s.opacity>0.05};' +
    'var txt=[].slice.call(document.querySelectorAll("button,a,h1,h2,h3,p,label,input,select,span,li,[role=button],img,svg,video")).filter(function(e){return vis(e)&&(/^(INPUT|SELECT|IMG|svg|VIDEO)$/.test(e.tagName)||(e.textContent||"").trim().length>0)}).length;' +
    'var flat=true,cvs=[].slice.call(document.querySelectorAll("canvas")).filter(vis);if(!cvs.length)flat=true;cvs.forEach(function(cv){try{if(!cv.width||!cv.height){return}var o=document.createElement("canvas");o.width=96;o.height=54;var oc=o.getContext("2d");oc.drawImage(cv,0,0,96,54);var d=oc.getImageData(0,0,96,54).data,seen={},n=0;for(var i=0;i<d.length;i+=4){var k=(d[i]>>4)+","+(d[i+1]>>4)+","+(d[i+2]>>4);if(!seen[k]){seen[k]=1;if(++n>3){flat=false;return}}}}catch(_){flat=false}});' +
    'if(!txt&&flat){var hid=[].slice.call(document.querySelectorAll("body [id]")).filter(function(e){return/^(SECTION|DIV|MAIN|HEADER|NAV|ASIDE|DIALOG)$/.test(e.tagName)&&getComputedStyle(e).display==="none"&&e.children.length}).slice(0,8).map(function(e){return"#"+e.id+(e.className?" (class: "+String(e.className).slice(0,40)+", inline display: "+(e.style.display||"not set")+")":"")});' +
    'add({msg:"BLANK SCREEN: one second after loading the page shows nothing a player can see or tap (no visible text or buttons"+(cvs.length?", and the canvas is one flat colour":"")+"). Hidden screens: "+(hid.join(", ")||"none found")+". Make sure the first screen (title / menu / start) really becomes visible: if it has a class such as hidden whose CSS is display:none (often !important), setting style.display cannot show it; remove the class with classList.remove instead, and use the same method everywhere screens are shown and hidden",blank:true})}}catch(x){}},1000);' +
    'function key(k,c){["keydown","keyup"].forEach(function(t){var ev=new KeyboardEvent(t,{key:k,code:c,bubbles:true});document.dispatchEvent(ev)})}' +
    'setTimeout(function(){try{var bs=[].slice.call(document.querySelectorAll("button,[role=button]"));var pick=bs.filter(function(b){return/start|play|begin|new game|go\\b/i.test(b.textContent)});(pick.length?pick:bs.slice(0,1)).slice(0,2).forEach(function(b){b.click()});' +
    'var cv=document.querySelector("canvas");if(cv){var r=cv.getBoundingClientRect();["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function(t){cv.dispatchEvent(new MouseEvent(t,{bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}))})}' +
    'key("ArrowRight","ArrowRight");key(" ","Space");key("Enter","Enter");key("w","KeyW");key("ArrowUp","ArrowUp")}catch(x){add({msg:String(x&&x.message||x),stack:String(x&&x.stack||"")})}},1200);' +
    // phone play: a thumb dragging a joystick in the lower left, taps in the lower right, then every button once
    'function tch(type,x,y,tg){var t=tg||document.elementFromPoint(x,y)||document.body;try{var T=new Touch({identifier:7,target:t,clientX:x,clientY:y,pageX:x,pageY:y});t.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==="touchend"?[]:[T],targetTouches:type==="touchend"?[]:[T],changedTouches:[T]}))}catch(_){}' +
    'try{t.dispatchEvent(new PointerEvent(type==="touchstart"?"pointerdown":type==="touchmove"?"pointermove":"pointerup",{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:7,pointerType:"touch",isPrimary:true}))}catch(_){}}' +
    'setTimeout(function(){try{var W=innerWidth,H=innerHeight,x0=W*0.18,y0=H*0.8,tg=document.elementFromPoint(x0,y0);tch("touchstart",x0,y0,tg);' +
    '[1,2,3,4,5,6].forEach(function(i){setTimeout(function(){tch("touchmove",x0+i*8,y0-i*6,tg)},i*60)});setTimeout(function(){tch("touchend",x0+48,y0-36,tg)},450);' +
    'setTimeout(function(){tch("touchstart",W*0.85,H*0.82);setTimeout(function(){tch("touchend",W*0.85,H*0.82)},80)},550);' +
    'setTimeout(function(){var bs=[].slice.call(document.querySelectorAll("button,[role=button]")).filter(function(b){var r=b.getBoundingClientRect();return r.width>0&&r.height>0&&!/quit|reset|delete|restart|new (game|life)|play again|clear/i.test(b.textContent)}).slice(0,10);' +
    'bs.forEach(function(b,i){setTimeout(function(){try{b.click()}catch(x){add({msg:String(x&&x.message||x),stack:String(x&&x.stack||"")})}},i*90)})},700)}catch(x){add({msg:String(x&&x.message||x),stack:String(x&&x.stack||"")})}},1700);' +
    'setTimeout(function(){parent.postMessage({ub:T,errs:E},"*")},' + Math.max(3600, (ms || 4000) - 800) + ');' : '') +
    '})();<\/script>';
}
function inject(html, extra){ return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + extra) : extra + html; }
// which project file an error came from, and the line, from the address in the error or its stack
function errorSpot(b, e){
  if(e.path && b.files.has(e.path)) return { file: e.path, line: e.path !== b.entry || /inline/.test(e.where || '') ? (e.line || 0) : 0 };
  let file = '', line = e.line || 0;
  const m = (String(e.stack || '') + '\n' + String(e.file || '') + ':' + line).match(/unison\.virtual\/([^\s:()]+):(\d+)/);
  if(m){ file = m[1]; line = +m[2]; }
  else if(e.file){ const hit = Object.entries(b.imap).find(([, d]) => d === e.file); if(hit) file = hit[0].slice(VBASE.length); else if(b.files.has(e.file)) file = e.file; }
  if(!b.files.has(file)) file = b.entry;
  return { file, line: file !== b.entry ? line : 0 };
}
// A page you can open and use (the preview): same bundle, errors are sent out as they happen.
function previewPage(filesIn, tag, lite){ // eslint-disable-line
  const b = bundlePage(filesIn); if(!b) return null;
  return { html: inject(b.html, probeScript(tag || 'pv', b.texts, 'preview') + b.head + (lite ? LITE_CSS : '')), spot: e => errorSpot(b, e), entry: b.entry };
}
// Run it: load the finished web project in a locked-down hidden frame (its own blank origin: it can't see
// UNISON, your key or your storage, and it can't navigate, open windows or submit forms), press a few keys and
// buttons like a player would, and collect every error it throws. Static checks can't see "x is undefined" or
// "cannot read properties of null": this does, and the builder sends each one back to be fixed.
// Resolves to { ran:false } when there's no page to open (a server, Python, a bundler project).
function runOnce(b, mode, ms){
  const wide = /landscape|rotate (your|the) (phone|device)|turn your phone/i.test(b.html + ' ' + Object.values(b.texts || {}).join(' ').slice(0, 400000));
  return new Promise(resolve => {
    const tag = 'ub' + Math.random().toString(36).slice(2);
    const html = inject(b.html, probeScript(tag, b.texts, mode === 'diag' ? 'check-quiet' : 'check', ms) + b.head + LITE_CSS);
    const fr = document.createElement('iframe');
    fr.setAttribute('sandbox', 'allow-scripts');
    fr.setAttribute('aria-hidden', 'true'); fr.tabIndex = -1;
    fr.style.cssText = 'position:fixed;left:0;top:0;width:' + (wide ? '760px;height:360px' : '400px;height:700px') + ';opacity:0;pointer-events:none;z-index:-1;border:0';
    let done = false;
    const finish = (errs, timedOut) => { if(done) return; done = true; removeEventListener('message', onMsg); clearTimeout(timer); fr.remove(); resolve({ errs: errs || [], timedOut }); };
    const onMsg = ev => { if(ev.source === fr.contentWindow && ev.data && ev.data.ub === tag && ev.data.errs) finish(ev.data.errs, false); };
    addEventListener('message', onMsg);
    const timer = setTimeout(() => finish([], true), (ms || 4000) + 4000);
    fr.srcdoc = html;
    document.body.appendChild(fr);
  });
}
// The "Script error." some browsers report for sandboxed pages says nothing about what went wrong. When that's all
// we got, run it again in diagnose mode to get the real error; if even that finds nothing, say plainly what's known.
function runCheck(filesIn, ms){
  return (async () => {
    if(typeof document === 'undefined') return { ran:false };
    const b = bundlePage(filesIn); if(!b) return { ran:false };
    const r = await runOnce(b, 'check', ms);
    let errs = r.errs;
    if(errs.some(e => e.muted)){
      const d = bundlePage(filesIn, true), r2 = d ? await runOnce(d, 'diag', 2500) : { errs: [] };
      const found = r2.errs.filter(e => !e.muted);
      errs = errs.filter(e => !e.muted).concat(found);
      if(!errs.length){
        const ext = [...String(b.html).matchAll(/<script\b[^>]*\bsrc=["']((?:https?:)?\/\/[^"']+)["']/gi)].map(m => m[1]);
        errs.push({ msg: 'an error happens after the page has loaded (most likely when Start is pressed, a key is pressed or in the game loop), but this browser hid its details' +
          (ext.length ? '. It may come from a library loaded from another site (' + ext.slice(0, 4).join(', ') + '): check that it is used exactly as that library documents' : '') +
          '. Read the code that runs on Start, on key presses and every frame, and fix whatever would throw (a name that is never defined, a null element, a method that does not exist)', generic: true });
      }
    }
    const byFile = new Map();
    for(const e of errs){
      const { file, line } = errorSpot(b, e);
      const txt = (e.blank ? '' : 'throws when the page runs: ') + String(e.msg).slice(0, e.generic || e.blank ? 900 : 400) + (e.where && /inline/.test(e.where) ? ' (' + e.where + (line ? ', line ' + line : '') + ')' : line ? ' (line ' + line + ')' : '');
      if(!byFile.has(file)) byFile.set(file, []); const a = byFile.get(file); if(!a.includes(txt) && a.length < 8) a.push(txt);
    }
    if(r.timedOut){ if(!byFile.has(b.entry)) byFile.set(b.entry, []); byFile.get(b.entry).push('the page never finished starting: it froze or got stuck in a loop while loading'); }
    return { ran:true, ok: !byFile.size, issues: [...byFile].map(([path, problems]) => ({ path, problems })) };
  })();
}

const api = { _runOnce: runOnce, jsExportList, runCheck, previewPage, bundlePage, checkProject, autoFix, apiSummary, jsExports, jsImports, jsSyntax, isModuleSrc, writeOrder, contractText, normalizePlan, relRef, resolveRef };
if(typeof module !== 'undefined' && module.exports) module.exports = api; else root.UBuild = api;
})(typeof window !== 'undefined' ? window : globalThis);
