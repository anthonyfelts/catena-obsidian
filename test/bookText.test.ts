import { describe, expect, it, vi } from "vitest";
import { BookTexts } from "../src/core/bookText";

const book = () => ({ sections: [{ id: "a", createDocument: vi.fn(async () => ({ n: 0 }) as any) }, { id: "b", createDocument: vi.fn(async () => ({ n: 1 }) as any) }], destroy: vi.fn(), resolveHref: () => null });

describe("BookTexts", () => {
  it("opens a book once, also for concurrent callers, and caches documents", async () => {
    const b = book();
    const open = vi.fn(async () => b as any);
    const t = new BookTexts(open);
    const [d1, d2] = await Promise.all([t.doc("x", 0), t.doc("x", 0)]);
    expect(d1).toBe(d2);
    expect(open).toHaveBeenCalledTimes(1);
    expect(b.sections[0].createDocument).toHaveBeenCalledTimes(1);
  });
  it("keeps only the most recently used books", async () => {
    const made = new Map<string, ReturnType<typeof book>>();
    const t = new BookTexts(async (id) => { const b = book(); made.set(id, b); return b as any; }, 2);
    await t.doc("a", 0); await t.doc("b", 0); await t.doc("a", 1); await t.doc("c", 0);
    await Promise.resolve();
    expect(made.get("b")!.destroy).toHaveBeenCalledTimes(1);
    expect(made.get("a")!.destroy).not.toHaveBeenCalled();
  });
  it("does not remember a failure", async () => {
    const open = vi.fn().mockRejectedValueOnce(new Error("no")).mockResolvedValue(book());
    const t = new BookTexts(open as any);
    await expect(t.doc("x", 0)).rejects.toThrow("no");
    await expect(t.doc("x", 0)).resolves.toBeTruthy();
    await expect(t.doc("x", 7)).rejects.toThrow("section 7");
  });
  it("releases everything, including a book still opening", async () => {
    const b = book(); let go!: (x: any) => void;
    const t = new BookTexts(() => new Promise<any>((r) => { go = r; }));
    const p = t.book("x");
    t.release();
    go(b);
    await p; await Promise.resolve();
    expect(b.destroy).toHaveBeenCalledTimes(1);
  });
});
