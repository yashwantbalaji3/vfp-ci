/**
 * Brand menus used as REFERENCE evidence for other branches (owner, 30 Nov 2026 10:34 UTC, item 2; P-106-2 principle
 * approved 29 Nov 2026 23:40 UTC). A brand menu may stand for a branch's published dish names, ingredients and allergen
 * statements. It never says that a dish is available at that branch, what it costs there, or its nutrition there:
 * those stay per branch and stay unknown until a source for that branch says so. Nothing here confirms a diet,
 * includes a meal or publishes anything. Every version of the brand source is kept, with what changed between them.
 */

/** What a brand reference may and may not stand for at a branch. */
export const REFERENCE_COVERS = ["dish names", "ingredients", "allergen statements"] as const;
export const REFERENCE_NEVER = ["availability at the branch", "price at the branch", "nutrition at the branch"] as const;

export type BrandSourceVersion = {
  url: string;
  /** When our copy was saved (from the fetch log), and the dates printed inside the file. */
  savedAt: string;
  fileCreated: string | null;
  /** How the researched records use this version today. */
  use: string;
};

export type BrandReference = {
  brand: string;
  /** The researched place whose records hold the brand menu's facts. */
  researchedPlace: { label: string; street: string; postcode: string };
  /** Branches the brand menu stands for, by address, with the evidence that ties each to it. */
  branches: { street: string; postcode: string; area: string; evidence: string[] }[];
  /** Every version of the brand source, oldest first. None is deleted when a newer one appears. */
  versions: BrandSourceVersion[];
  /** What changed between the two newest versions, from a line-by-line comparison of the saved copies. */
  changes: { removed: string[]; added: string[]; unchanged: string };
  /** Researched dishes that are not on the newest version: their facts are kept but marked as from an older edition. */
  notOnNewest: string[];
  /** What the evidence does not show. */
  limits: string[];
};

export const BRAND_REFERENCES: BrandReference[] = [
  {
    brand: "NAYA",
    researchedPlace: { label: "NAYA", street: "500 Boylston St", postcode: "02116" },
    branches: [
      {
        street: "1375 Boylston St",
        postcode: "02215",
        area: "Fenway / Kenmore",
        evidence: [
          "NAYA's own store locator (saved 28 Nov 2026) lists it as naya-fenway among its locations",
          "Its own branch page (saved 28 Nov 2026) links only to the brand menu page /the-menu/",
        ],
      },
      {
        street: "95 Summer St",
        postcode: "02110",
        area: "Downtown / Financial District / Chinatown",
        evidence: [
          "NAYA's own store locator (saved 28 Nov 2026) lists it as summer-street-naya among its locations",
          "Its own branch page (saved 28 Nov 2026) links only to the brand menu page /the-menu/",
        ],
      },
    ],
    versions: [
      {
        url: "https://images.getbento.com/accounts/68d11e9348e2111e15250c0329f33fdc/media/V715GE8MSkyWSbFITXjv_NAYA_MA_MENU_NUTRITIONAL_GUIDE_26_0730_DF.pdf",
        savedAt: "2026-11-18",
        fileCreated: "2026-07-31",
        use: "552 researched facts for the Back Bay record cite it (534 printed nutrition figures, 18 diet labels)",
      },
      {
        url: "https://images.getbento.com/accounts/68d11e9348e2111e15250c0329f33fdc/media/DF4zQSKSoCBYi7I3gKex_NAYA_MA_MENU_NUTRITIONAL_GUIDE_26_1124_V001.pdf",
        savedAt: "2026-11-28",
        fileCreated: "2026-11-24",
        use: "The version the brand menu page links today; compared with the July version, not yet drafted from",
      },
    ],
    changes: {
      removed: ["Rotisserie Chicken (a protein choice)", "Chicken Tahini Caesar Roll (marked limited time)"],
      added: ["Ginger Molasses Cookie"],
      unchanged:
        "Every other nutrition row has the same figures, and every other row of the allergy and dietary grid has the same marks (75 rows compared as images)",
    },
    notOnNewest: ["Rotisserie Chicken", "Rotisserie Chicken (in a roll)", "Chicken Tahini Caesar Roll", "Tahini Caesar Dressing (in a roll)"],
    limits: [
      'The file name says "MA", but nothing inside the file or on the branch pages names a branch; the same menu page serves NAYA locations in several states',
      "The brand menu page and the guide print no prices, so no branch price comes from them",
      "Nothing says every dish is sold at every branch",
    ],
  },
];

/** The brand reference that stands for a branch at this address, if any. Addresses compare without case or spaces. */
export function referenceFor(street: string, postcode: string): BrandReference | null {
  const k = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  return BRAND_REFERENCES.find((b) => b.branches.some((x) => k(x.street) === k(street) && x.postcode === postcode)) ?? null;
}
