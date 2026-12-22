import { describe, expect, it } from "vitest";
import { bestReading, compareFact, fold } from "../../scripts/lib/source-compare.mjs";

const page = (s: string) => fold(s);
const ing = (dish: string, items: string[]) => ({ dish, kind: "listed_ingredients", value: { items } });

describe("ingredients printed with one shared noun (owner, 30 Nov 2026: mechanical mismatches resolved automatically)", () => {
  it('finds "coconut chutney" in "coconut and ginger chutneys"', () => {
    const t = page("Cheese Pesarattu A savory green mung-lentil crepe with cheese, served alongside coconut and ginger chutneys. Order Now");
    expect(compareFact(t, ing("Cheese Pesarattu", ["cheese", "coconut chutney", "ginger chutney"])).result).toBe("found");
  });
  it("still misses an ingredient the entry does not name", () => {
    const t = page("Cheese Pesarattu served alongside coconut and ginger chutneys.");
    expect(compareFact(t, ing("Cheese Pesarattu", ["tomato chutney"])).result).toBe("not_found");
  });
  it("never joins words that are not a list", () => {
    const t = page("Bowl with coconut rice and mango chutneys");
    expect(compareFact(t, ing("Bowl", ["coconut chutney"])).result).toBe("not_found");
  });
});

describe("several readings of one saved file", () => {
  it("takes the first reading that finds the fact, otherwise the first result", () => {
    const nf = { result: "not_found", detail: "a" };
    const f = { result: "found", detail: "b" };
    expect(bestReading([nf, f])).toBe(f);
    expect(bestReading([nf, { result: "not_found", detail: "c" }])).toBe(nf);
  });
});
