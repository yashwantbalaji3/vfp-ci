import { describe, expect, it } from "vitest";
import { compareFact, pageText } from "../../scripts/lib/source-compare.mjs";

// Owner decision 28 Nov 2026 17:22 UTC, item 3: "Veg" is a vegetarian designation only when the restaurant clearly uses
// it as the dish's own label; ambiguous uses are not proof, and it never says vegan or egg-free.
const html = `
<div class="qs-picker-fill-card--veg"><h4>VEG FILLINGS</h4><p>Choose from our classic fillings.</p></div>
<article class="mm-card"><span class="mm-pill">Veg</span><span>Photo coming soon</span><h3>Spicy Potatoes Canteen Sandwich</h3><p>Filled with spicy potatoes.</p><a>Order now</a></article>
<article class="mm-card"><span class="mm-pill">Veg</span><span>Photo coming soon</span><h3>Egg Salad Canteen Sandwich</h3><p>Filled with egg salad.</p><a>Order now</a></article>
<article class="mm-card"><span>Photo coming soon</span><h3>Mixed Veg Dosa</h3><p>Crisp dosa filled with mixed veg.</p></article>
<article class="mm-card"><span>Photo coming soon</span><h3>Masala Dosa</h3><p>Potatoes, mixed veg masala dosa style.</p></article>
<h2>Pulao</h2><p>Veg Pulao. Rice pilaf.</p>`;
const text = pageText(html);
const diet = (dish: string, claim = "vegetarian") => compareFact(text, { kind: "dietary_status", dish, subject: claim, value: { claim, status: "yes" } });

describe('"Veg" as a restaurant diet label', () => {
  it("counts a separate Veg badge on the dish's own entry, as a dish-level label", () => {
    const r = diet("Spicy Potatoes Canteen Sandwich");
    expect(r.result).toBe("found");
    expect(r.detail).toMatch(/on the dish's own entry/);
  });

  it("counts for vegetarian only, never vegan", () => {
    expect(diet("Spicy Potatoes Canteen Sandwich", "vegan").result).toBe("not_found");
  });

  it("does not count Veg inside a dish name, an ingredient phrase or a filling heading", () => {
    expect(diet("Mixed Veg Dosa").result).toBe("not_found");
    expect(diet("Veg Pulao").result).toBe("not_found");
    expect(diet("Masala Dosa").result).toBe("not_found");
  });

  it("an egg dish with a Veg badge is still found as vegetarian; egg-free is decided elsewhere and stays excluded", () => {
    expect(diet("Egg Salad Canteen Sandwich").result).toBe("found");
  });
});

// Validation sample, 28 Nov 2026: two ways a diet word could be credited to the wrong place, both found by hand.
describe("a diet word is credited only to the dish it belongs to", () => {
  const page = pageText(`
    <h3>Specialties</h3>
    <h5>Pork Intestines Noodle Soup $12.15 Freshly hand-pulled noodles, cooked with pork intestines</h5>
    <h3>Vegetarian</h3>
    <h5>Hot sour noodle veg soup $8.97 Freshly hand-pulled noodles in hot spicy sour veg soup</h5>
    <h5>Hand-Pulled Noodles $6.87 Freshly hand-pulled noodles, seasoned with minced garlic</h5>
    <h3>Mains</h3>
    <h5>Emperor Tofu $20.95 golden crisp soft tofu topped with vegetarian ham</h5>
    <h5>Tomato basil pasta $18 tomato sauce, fresh basil, parmesan | vegan option</h5>
    <h5>Vegan burger $19 lettuce, tomato</h5>`);
  const veg = (dish: string, claim: string, section: string | null, price: string | null) =>
    compareFact(page, { kind: "dietary_status", dish, subject: claim, section, value: { claim, status: "yes" } }, [], price, ["Specialties", "Vegetarian", "Mains"]);

  it("a name printed inside another dish's description is not the dish's entry", () => {
    const r = veg("Hand-Pulled Noodles", "vegetarian", "Vegetarian", "6.87");
    expect(r.result).toBe("found");
    expect(r.detail).toMatch(/section heading "Vegetarian".*printed before the dish/);
  });

  it("a section heading counts only when printed before the dish, with no other drafted section in between", () => {
    expect(veg("Emperor Tofu", "vegetarian", "Vegetarian", "20.95").result).toBe("not_found");
  });

  it('"vegetarian ham" and "vegan option" are not labels', () => {
    expect(veg("Emperor Tofu", "vegetarian", null, "20.95").result).toBe("not_found");
    expect(veg("Tomato basil pasta", "vegan", null, "18").result).toBe("not_found");
  });

  it("the restaurant's own dish name carrying the word counts", () => {
    const r = veg("Vegan burger", "vegan", null, "19");
    expect(r.result).toBe("found");
    expect(r.detail).toMatch(/own name/);
  });
});
