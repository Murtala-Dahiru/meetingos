import { describe, expect, it } from "vitest";
import { decodeMentions, encodeMentions, isJustEmoji, linksIn, mentionedIds, mentionsEveryone, parseInline, parseMessage, plainText } from "@/lib/communicate/format";
import { channelName, directKeyOf, formatBytes, formatDuration } from "@/lib/communicate/model";

describe("message text", () => {
  it("reads the common marks", () => {
    expect(parseInline("a **b** _c_ ~~d~~ `e*f*`")).toEqual([
      { t: "text", v: "a " }, { t: "bold", c: [{ t: "text", v: "b" }] }, { t: "text", v: " " }, { t: "italic", c: [{ t: "text", v: "c" }] },
      { t: "text", v: " " }, { t: "strike", c: [{ t: "text", v: "d" }] }, { t: "text", v: " " }, { t: "code", v: "e*f*" },
    ]);
  });
  it("leaves ordinary text alone", () => {
    for (const text of ["snake_case_name", "2 * 3 * 4", "a*b*c", "5_000_000", "**", "* *", "~~"]) expect(parseInline(text)).toEqual([{ t: "text", v: text }]);
  });
  it("never produces markup from what people type", () => {
    expect(parseMessage('<img src=x onerror="alert(1)"><script>1</script>')).toEqual([{ t: "p", c: [{ t: "text", v: '<img src=x onerror="alert(1)"><script>1</script>' }] }]);
  });
  it("links only http addresses, without the sentence around them", () => {
    expect(linksIn("see (https://a.example/x_(y)), https://b.example. javascript:alert(1)")).toEqual(["https://a.example/x_(y)", "https://b.example"]);
    expect(parseInline("javascript:alert(1)")).toEqual([{ t: "text", v: "javascript:alert(1)" }]);
  });
  it("reads lists, quotes and code blocks", () => {
    expect(parseMessage("Hi\n- one\n- two\n1. first\n> said\n```ts\nconst a = 1;\n```\nbye").map((block) => block.t)).toEqual(["p", "list", "list", "quote", "pre", "p"]);
    expect(parseMessage("```\n  keep\n```")).toEqual([{ t: "pre", v: "  keep" }]);
  });
  it("keeps line breaks inside a paragraph", () => {
    expect(parseMessage("a\nb\n\nc")).toEqual([{ t: "p", c: [{ t: "text", v: "a\nb" }] }, { t: "p", c: [{ t: "text", v: "c" }] }]);
  });
  it("is fast on hostile input", () => {
    const started = performance.now();
    for (const text of ["*".repeat(12_000), "_a".repeat(6000), "**a ".repeat(3000), "`".repeat(12_000), "> ".repeat(6000), "https://".repeat(1500), `${"(".repeat(6000)}https://a${")".repeat(5000)}`]) parseMessage(text);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("mentions", () => {
  const people = [{ id: "u1", name: "Ann" }, { id: "u2", name: "Ann Lee" }];
  it("go by id, the longest name first, and back", () => {
    const body = encodeMentions("@Ann Lee and @Ann", people);
    expect(body).toBe("<@u2> and <@u1>");
    expect(decodeMentions(body, (id) => people.find((p) => p.id === id)!.name).text).toBe("@Ann Lee and @Ann");
  });
  it("in code call nobody", () => {
    expect(mentionedIds("`<@u1>` ```\n<@u2>\n``` <@u3>")).toEqual(["u3"]);
    expect(mentionsEveryone("`<!everyone>`")).toBe(false);
    expect(mentionsEveryone(encodeMentions("@everyone hi", [{ id: "everyone", name: "everyone" }]))).toBe(true);
  });
  it("show as names in one line", () => {
    expect(plainText("**Hi** <@u1>\n- a\n- b", () => "Ann")).toBe("Hi @Ann a, b");
    expect(plainText("x".repeat(500), undefined, 10)).toBe("xxxxxxxxx…");
  });
});

it("knows messages that are only emoji", () => {
  for (const yes of ["👍", "👨‍👩‍👧 🎉", "👋🏽", "❤️"]) expect(isJustEmoji(yes)).toBe(true);
  for (const no of ["👍 ok", "123", "", "👍👍👍👍"]) expect(isJustEmoji(no)).toBe(false);
});

it("names things", () => {
  expect(channelName("  #Design Reviews! ")).toBe("design-reviews");
  expect(channelName("Büro 東京")).toBe("büro-東京");
  expect(channelName("---")).toBe("");
  expect(directKeyOf("b", "a")).toBe(directKeyOf("a", "b"));
  expect([formatDuration(5), formatDuration(65), formatDuration(3661)]).toEqual(["0:05", "1:05", "1:01:01"]);
  expect([formatBytes(10), formatBytes(2048), formatBytes(1.5 * 1024 * 1024)]).toEqual(["10 B", "2 KB", "1.5 MB"]);
});
