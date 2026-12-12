// Small Markdown renderer written for UNISON (no third-party code). Output is always run through DOMPurify
// before it reaches the page. Handles: code blocks, inline code, headings, bold/italic/strike, links,
// lists, blockquotes, tables, horizontal rules, line breaks and syntax colors in code blocks. Exposed as window.marked.parse for the chat.
(() => {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function inline(s) {
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = esc(s)
      .replace(/!\[([^\]]*)\]\((https?:[^)\s]+)\)/g, '<img alt="$1" src="$2">')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_]+)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>").replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, "$1<em>$2</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>");
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => "<code>" + esc(codes[+i]) + "</code>");
  }

  // ---- syntax colors for code blocks (written for UNISON, no third-party code). Every token is escaped, and the
  // spans only add color: the text inside stays exactly the code (copy and save read it unchanged).
  const KW = {
    js: "const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|export|from|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|this|super|null|undefined|true|false|yield|delete|void|static|get|set|interface|type|enum|implements|public|private|protected|readonly|as",
    py: "def|class|return|if|elif|else|for|while|import|from|as|with|try|except|finally|raise|lambda|None|True|False|and|or|not|in|is|pass|yield|async|await|global|nonlocal|break|continue|self|print",
    lua: "local|function|end|if|then|else|elseif|for|in|do|while|repeat|until|return|nil|true|false|and|or|not|break|self",
    sh: "if|then|else|elif|fi|for|in|do|done|while|case|esac|function|return|export|local|echo|cd|sudo|exit",
    c: "int|char|float|double|void|long|short|unsigned|signed|struct|union|enum|typedef|const|static|return|if|else|for|while|do|switch|case|break|continue|new|delete|class|public|private|protected|namespace|using|include|true|false|null|nullptr|bool|string|var|func|fn|let|mut|impl|pub|use|package|import|def"
  };
  const LANGS = { js:"js", javascript:"js", mjs:"js", jsx:"js", ts:"js", typescript:"js", tsx:"js", json:"js", py:"py", python:"py", lua:"lua", luau:"lua",
    sh:"sh", bash:"sh", shell:"sh", zsh:"sh", html:"html", htm:"html", xml:"html", svg:"html", vue:"html", css:"css", scss:"css",
    c:"c", cpp:"c", "c++":"c", cs:"c", csharp:"c", java:"c", go:"c", rust:"c", rs:"c", kotlin:"c", swift:"c", php:"c", dart:"c" };
  const span = (cls, t) => '<span class="tk-' + cls + '">' + esc(t) + "</span>";
  function codeHL(code, kind) {
    const kw = KW[kind] || KW.js;
    const cm = kind === "py" || kind === "sh" ? "#[^\\n]*" : kind === "lua" ? "--\\[\\[[\\s\\S]*?\\]\\]|--[^\\n]*" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
    const str = kind === "py" ? '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|' : "";
    const rx = new RegExp("(" + cm + ")|(" + str + '"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`)|(\\b(?:0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?)\\b)|(\\b(?:' + kw + ')\\b)|([A-Za-z_$][\\w$]*)(?=\\s*\\()|(\\.[A-Za-z_$][\\w$]*)|(@[\\w.]+)', "g");
    let out = "", last = 0, m;
    while ((m = rx.exec(code))) {
      out += esc(code.slice(last, m.index));
      const cls = m[1] ? "cm" : m[2] ? "str" : m[3] ? "num" : m[4] ? "kw" : m[5] ? "fn" : m[6] ? "prop" : "dec";
      if (m[6]) out += "." + span(cls, m[6].slice(1)); else out += span(cls, m[0]);
      last = rx.lastIndex;
    }
    return out + esc(code.slice(last));
  }
  function cssHL(code) {
    const rx = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(@[\w-]+)|(#[0-9a-fA-F]{3,8}\b)|(-?\b\d+(?:\.\d+)?(?:px|em|rem|vh|vw|%|s|ms|deg|fr)?\b)|([\w-]+)(?=\s*:[^{};]*[;}\n])|([^{}\s;][^{};]*?)(?=\s*\{)/g;
    let out = "", last = 0, m;
    while ((m = rx.exec(code))) {
      out += esc(code.slice(last, m.index));
      out += span(m[1] ? "cm" : m[2] ? "str" : m[3] ? "kw" : m[4] ? "num" : m[5] ? "num" : m[6] ? "prop" : "sel", m[0]);
      last = rx.lastIndex;
    }
    return out + esc(code.slice(last));
  }
  function htmlHL(code) {
    let out = "", i = 0;
    const tagRx = /<!--[\s\S]*?-->|<\/?[A-Za-z][\w:-]*(?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*\s*\/?>/g;
    let m;
    while ((m = tagRx.exec(code))) {
      out += esc(code.slice(i, m.index));
      const t = m[0];
      if (t.startsWith("<!--")) out += span("cm", t);
      else {
        const nm = t.match(/^<\/?[A-Za-z][\w:-]*/)[0];
        out += span("tag", nm) + t.slice(nm.length).replace(/([^\s"'>\/=]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s>]+)?|(\/?>)$|[\s\S]/g, (all, a, eq, v, end) =>
          end ? span("tag", end) : a ? span("attr", a) + (eq ? esc(eq) : "") + (v ? span("str", v) : "") : esc(all));
        // the inside of <script> and <style> gets its own colors
        const inner = /^<(script|style)\b/i.exec(t);
        if (inner && !/\/>$/.test(t)) {
          const close = code.toLowerCase().indexOf("</" + inner[1].toLowerCase(), tagRx.lastIndex);
          const end = close < 0 ? code.length : close;
          const body = code.slice(tagRx.lastIndex, end);
          out += inner[1].toLowerCase() === "style" ? cssHL(body) : codeHL(body, "js");
          tagRx.lastIndex = end; i = end; continue;
        }
      }
      i = tagRx.lastIndex;
    }
    return out + esc(code.slice(i));
  }
  function highlight(code, lang) {
    // colors cost one element per word: big files, and more than ~40k characters of colored code per message, stay plain
    // so long chats full of projects never use too much memory on a phone
    if (code.length > 20000 || hlBudget - code.length < 0) return esc(code);
    hlBudget -= code.length;
    let kind = LANGS[(lang || "").toLowerCase()];
    if (!kind) kind = /^\s*(<!doctype|<html|<[a-z]+[\s>])/i.test(code) ? "html" : /^\s*([.#@:]?[\w-]+[^{}\n]*\{)/.test(code) && /:\s*[^;]+;/.test(code) && !/\bfunction\b|=>|\bconst\b/.test(code) ? "css" : "js";
    try { return kind === "html" ? htmlHL(code) : kind === "css" ? cssHL(code) : codeHL(code, kind); } catch (e) { return esc(code); }
  }
  let hlBudget = 40000;
  function parse(src, opts = {}) {
    if (!opts.__inner) hlBudget = 40000;
    const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
    const out = []; let i = 0;
    const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
    const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
    while (i < lines.length) {
      let l = lines[i];
      const fence = l.match(/^\s*(```|~~~)\s*([\w+#.-]*)/);
      if (fence) {
        const body = []; i++;
        while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
        i++;
        out.push(`<pre><code${fence[2] ? ` class="language-${esc(fence[2])}"` : ""}>${highlight(body.join("\n"), fence[2])}</code></pre>`);
        continue;
      }
      if (!l.trim()) { i++; continue; }
      const h = l.match(/^(#{1,6})\s+(.*)$/);
      if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
      if (/^\s*>/.test(l)) {
        const q = []; while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ""));
        out.push("<blockquote>" + parse(q.join("\n"), Object.assign({}, opts, { __inner: true })) + "</blockquote>"); continue;
      }
      if (l.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        const head = cells(l); i += 2; const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
        out.push("<table><thead><tr>" + head.map((c) => `<th>${c}</th>`).join("") + "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + r.map((c) => `<td>${c}</td>`).join("") + "</tr>").join("") + "</tbody></table>");
        continue;
      }
      const li = l.match(/^\s*([-*+]|\d+[.)])\s+/);
      if (li) {
        const ordered = /\d/.test(li[1]); const items = [];
        while (i < lines.length) {
          const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
          if (m) { items.push(m[2]); i++; }
          else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1] += " " + lines[i].trim(); i++; }
          else break;
        }
        out.push(`<${ordered ? "ol" : "ul"}>` + items.map((t) => `<li>${inline(t)}</li>`).join("") + `</${ordered ? "ol" : "ul"}>`);
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*~~~|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) para.push(inline(lines[i++]));
      out.push("<p>" + para.join(opts.breaks ? "<br>" : " ") + "</p>");
    }
    return out.join("\n");
  }
  window.marked = { parse };
  window.unisonHL = highlight;   // the live code windows while a project is being written use the same colors
})();
