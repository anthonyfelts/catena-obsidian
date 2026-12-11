// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { buildBdagDom } from "../src/ui/bdagDom";

beforeAll(() => {
  const P = HTMLElement.prototype as any;
  P.createEl = function (tag: string) { const el = document.createElement(tag); this.appendChild(el); return el; };
  P.addClass = function (c: string) { this.classList.add(c); };
});

const build = (html: string) => { const p = document.createElement("div"); buildBdagDom(html, p); return p; };

describe("buildBdagDom", () => {
  it("keeps whitelisted elements and classes", () => {
    const p = build('<div><span class="catena-bdag-hw">h</span><b class="catena-bdag-gloss">poor</b> <span class="catena-bdag-sense">①</span><br><i>x</i><sup>1</sup></div>');
    expect(p.querySelector("span.catena-bdag-sense")?.textContent).toBe("①");
    expect(p.querySelector("div b.catena-bdag-gloss")?.textContent).toBe("poor");
    expect(p.querySelector("div > span.catena-bdag-hw")?.textContent).toBe("h");
    expect(p.querySelector("br")).toBeTruthy();
    expect(p.querySelector("i")?.textContent).toBe("x");
    expect(p.querySelector("sup")?.textContent).toBe("1");
  });
  it("drops script with its content", () => {
    const p = build("<div>a<script>alert(1)</script>b</div>");
    expect(p.querySelector("script")).toBeNull();
    expect(p.textContent).toBe("ab");
  });
  it("unwraps anchors and drops attributes", () => {
    const p = build('<a href="x" onclick="y">t</a>');
    expect(p.textContent).toBe("t");
    expect(p.querySelector("a")).toBeNull();
    expect(p.querySelectorAll("[onclick],[href]").length).toBe(0);
  });
  it("drops img entirely", () => {
    const p = build("<img src=x onerror=y>");
    expect(p.childNodes.length).toBe(0);
  });
  it("removes unmapped classes and other attributes", () => {
    const p = build('<span class="evil" style="x" id="i">t</span><b class="catena-bdag-greek">g</b><div class="catena-bdag-gloss">d</div>');
    const spans = p.querySelectorAll("span");
    expect(spans[0].getAttribute("class")).toBeNull();
    expect(spans[0].attributes.length).toBe(0);
    expect(p.querySelector("b")?.getAttribute("class")).toBeNull();
    expect(p.querySelector("div")?.getAttribute("class")).toBeNull();
  });
});
