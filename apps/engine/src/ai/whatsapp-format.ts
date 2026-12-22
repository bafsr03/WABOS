// The model writes Markdown out of habit; WhatsApp has its own, smaller syntax
// (*bold*, _italic_, ~strike~, ```mono```). Unconverted, a customer sees literal
// "**Bong Phoenix**" or "## Precios". This turns the common Markdown into
// WhatsApp formatting before an AI reply is sent. Pure and idempotent: text that
// is already WhatsApp-style passes through unchanged.
export function toWhatsApp(text: string): string {
  let t = text.replace(/\r\n/g, '\n');

  // Markdown bullets "* item" → "- item" (a leading "* " would read as bold).
  t = t.replace(/^(\s*)\*\s+/gm, '$1- ');
  // Headings "## Precios" → "*Precios*".
  t = t.replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm, '*$1*');
  // Bold: **x** / __x__ → *x* (italic _x_ is already WhatsApp syntax).
  t = t.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '*$1*');
  t = t.replace(/__(?=\S)([\s\S]*?\S)__/g, '*$1*');
  // Strikethrough ~~x~~ → ~x~.
  t = t.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '~$1~');
  // Links [label](url) → "label: url" (WhatsApp auto-links bare URLs).
  t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) =>
    label.trim() === url ? url : `${label}: ${url}`);
  // Horizontal rules and table separator rows have no WhatsApp equivalent.
  // [ \t] (not \s) so a match never swallows neighbouring lines.
  t = t.replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, '');
  t = t.replace(/^[ \t]*\|?([ \t]*:?-{3,}:?[ \t]*\|)+([ \t]*:?-{3,}:?)?[ \t]*(\n|$)/gm, '');
  // Collapse the blank lines the removals leave behind.
  return t.replace(/\n{3,}/g, '\n\n').trim();
}
