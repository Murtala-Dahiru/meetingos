import { describe, expect, it } from "vitest";
import { sanitizeEmailHtml, htmlToPlainText } from "@/lib/server/sanitize";

/**
 * Part 3.5 / Part 8 — untrusted email HTML must never survive with active
 * content, dangerous attributes, or unsafe schemes.
 */
describe("sanitizeEmailHtml", () => {
  it("strips <script> blocks entirely", () => {
    const result = sanitizeEmailHtml('<p>Hi</p><script>alert("xss")</script><p>Bye</p>');
    expect(result).toContain("Hi");
    expect(result).not.toContain("script");
    expect(result).not.toContain("alert");
  });

  it("strips inline event handlers", () => {
    const result = sanitizeEmailHtml('<img src="https://x.example/a.png" onerror="alert(1)">');
    expect(result).not.toContain("onerror");
    expect(result).toContain("src=\"https://x.example/a.png\"");
  });

  it("blocks javascript: and data: URLs on links", () => {
    expect(sanitizeEmailHtml('<a href="javascript:alert(1)">x</a>')).not.toContain("javascript:");
    expect(sanitizeEmailHtml('<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>')).not.toContain("data:");
  });

  it("blocks javascript: URLs on images but keeps https and cid", () => {
    expect(sanitizeEmailHtml('<img src="javascript:alert(1)">')).not.toContain("javascript:");
    expect(sanitizeEmailHtml('<img src="cid:logo">')).toContain("cid:logo");
    expect(sanitizeEmailHtml('<img src="https://x.example/a.png">')).toContain("https://x.example/a.png");
  });

  it("forces safe link attributes", () => {
    const result = sanitizeEmailHtml('<a href="https://example.com">site</a>');
    expect(result).toContain('rel="noopener noreferrer nofollow"');
    expect(result).toContain('target="_blank"');
  });

  it("strips style attributes and <style> blocks", () => {
    expect(sanitizeEmailHtml('<p style="color:red">x</p>')).not.toContain("style=");
    expect(sanitizeEmailHtml("<style>p{}</style><p>x</p>")).not.toContain("<style");
  });

  it("strips forms and iframes", () => {
    const result = sanitizeEmailHtml('<form action="https://evil.example"><input name="pw"></form><iframe src="https://evil.example"></iframe>');
    expect(result).not.toContain("<form");
    expect(result).not.toContain("<iframe");
    expect(result).not.toContain("<input");
  });

  it("preserves legitimate email formatting", () => {
    const result = sanitizeEmailHtml(
      '<p>Hello <strong>world</strong></p><blockquote>quoted</blockquote><table><tr><td colspan="2">cell</td></tr></table><a href="mailto:x@y.example">mail</a>',
    );
    expect(result).toContain("<strong>world</strong>");
    expect(result).toContain("<blockquote>quoted</blockquote>");
    expect(result).toContain('colspan="2"');
    expect(result).toContain("mailto:x@y.example");
  });

  it("keeps international characters intact", () => {
    const result = sanitizeEmailHtml("<p>Mit freundlichen Grüßen — 日本語 — Tomás</p>");
    expect(result).toContain("Mit freundlichen Grüßen — 日本語 — Tomás");
  });
});

describe("htmlToPlainText", () => {
  it("reduces HTML to clean text", () => {
    expect(htmlToPlainText('<p>Hello <b>there</b></p><script>bad()</script>')).toBe("Hello there");
  });
});
