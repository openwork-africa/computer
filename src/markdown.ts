// Markdown -> the small HTML a rich-text editor accepts on paste (text/html on the clipboard). Pure, no dependencies.
// Handles: # headings, paragraphs (lines joined), **bold**, *italic*, `code`, [links](url), - and 1. lists, > quotes, ``` code
// blocks. Images and horizontal rules are dropped (an editor cannot take them from a paste). Heading levels: X Articles has two,
// so `#` is h1 and every deeper level is h2 (an h3 and below paste as plain text there).

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Only http(s), mailto and relative links survive; anything else (javascript:) becomes plain text. */
const safeHref = (u: string) => (/^(https?:|mailto:|\/|#)/i.test(u.trim()) ? u.trim().replace(/"/g, "%22") : null);

export function inline(text: string): string {
  const codes: string[] = [];
  let s = escapeHtml(text).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(`<code>${c}</code>`) - 1}\u0000`);
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ""); // images
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) => {
    const href = safeHref(u.replace(/&amp;/g, "&"));
    return href ? `<a href="${href.replace(/&/g, "&amp;")}">${t}</a>` : t;
  });
  s = s.replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<strong>${a ?? b}</strong>`);
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)|(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, (_, p1, a, p2, b) => `${p1 ?? p2}<em>${a ?? b}</em>`);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => { if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`); para = []; };
  const UL = /^\s*[-*+]\s+(.*)$/, OL = /^\s*\d+[.)]\s+(.*)$/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (h) { flush(); const n = h[1].length === 1 ? 1 : 2; out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); continue; }
    if (/^\s*>/.test(line)) {
      flush();
      const q: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].replace(/^\s*>\s?/, ""));
      i--;
      out.push(`<blockquote>${markdownToHtml(q.join("\n"))}</blockquote>`);
      continue;
    }
    const list = UL.test(line) ? UL : OL.test(line) ? OL : null;
    if (list) {
      flush();
      const items: string[] = [];
      for (; i < lines.length && list.test(lines[i]); i++) items.push(`<li>${inline(lines[i].match(list)![1])}</li>`);
      i--;
      out.push(`${list === UL ? "<ul>" : "<ol>"}${items.join("")}${list === UL ? "</ul>" : "</ol>"}`);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (/^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(line)) { flush(); continue; }
    para.push(line.trim());
  }
  flush();
  return out.join("");
}
