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

const api = { jsExportList, checkProject, autoFix, apiSummary, jsExports, jsImports, jsSyntax, isModuleSrc, writeOrder, contractText, normalizePlan, relRef, resolveRef };
if(typeof module !== 'undefined' && module.exports) module.exports = api; else root.UBuild = api;
})(typeof window !== 'undefined' ? window : globalThis);
