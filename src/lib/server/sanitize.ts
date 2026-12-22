import sanitizeHtml from "sanitize-html";

/**
 * Server-side HTML sanitization for email bodies (Part 3.5, Part 8).
 *
 * Untrusted provider HTML passes through a strict allowlist before it is ever
 * stored — scripts, event handlers, styles, forms, and iframes are removed;
 * links are forced to safe schemes with `rel="noopener noreferrer nofollow"`
 * and `target="_blank"`. External images survive sanitization with their src
 * intact, but the reader blocks loading them behind a per-message consent
 * toggle (tracking-pixel protection); that rewrite happens at render time.
 */

const ALLOWED_TAGS = [
  "p", "br", "hr", "div", "span",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "strong", "b", "em", "i", "u", "s", "strike", "sub", "sup",
  "ul", "ol", "li", "dl", "dt", "dd",
  "blockquote", "pre", "code",
  "a", "img",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "col",
  "font", "center", "small", "abbr", "cite",
];

const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  // rel/target are set by the trusted transform below — they must survive
  // the allowlist, which is why they're listed here.
  a: ["href", "title", "rel", "target"],
  img: ["src", "alt", "width", "height", "border"],
  td: ["colspan", "rowspan", "align", "width", "bgcolor"],
  th: ["colspan", "rowspan", "align", "scope", "width"],
  table: ["align", "width", "border", "cellpadding", "cellspacing"],
  font: ["color", "face", "size"],
  div: ["align"],
  p: ["align"],
  span: ["lang"],
  abbr: ["title"],
};

export function sanitizeEmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedSchemes: ["http", "https", "mailto", "cid"],
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", {
        rel: "noopener noreferrer nofollow",
        target: "_blank",
      }),
    },
    // Unknown tags are discarded along with their content — no escaped
    // script bodies, no surprise elements.
    disallowedTagsMode: "discard",
    allowedSchemesByTag: { img: ["https", "http", "cid"] },
    nestingLimit: 20,
    nonTextTags: ["script", "style", "textarea", "noscript", "noembed"],
  });
}

/** Plaintext fallback used for snippets when only HTML exists. */
export function htmlToPlainText(html: string): string {
  const text = sanitizeHtml(html, {
    allowedTags: [], // strip everything
    allowedAttributes: {},
    disallowedTagsMode: "discard",
  });
  return text.replace(/\s+/g, " ").trim();
}
