// Address quality (backlog P1-13): which street lines are complete, and when an open-data record may stand in.
import { describe, expect, it } from "vitest";
import { classifyStreet, isComplete, proposeStreet, streetKey } from "../../scripts/lib/address-quality.mjs";

describe("street line classes", () => {
  it.each([
    ["653 Boylston St", "numbered"],
    ["1033-1035 Commonwealth Ave", "numbered"],
    ["37A Charles St", "numbered"],
    ["Public Market, 100 Hanover St", "after_place"],
    ["BOS Terminal C, 100 Harborside Dr", "after_place"],
    ["Faneuil Hall Marketplace", "landmark"],
    ["Logan Airport Terminal B", "landmark"],
    ["Ring Rd", "no_number"],
    ["Damrell Street", "no_number"],
    ["", "missing"],
    [null, "missing"],
  ])("%s is %s", (street, cls) => {
    expect(classifyStreet(street)).toBe(cls);
  });

  it("complete means a house number somewhere a person can use", () => {
    expect(isComplete("Public Market, 100 Hanover St")).toBe(true);
    expect(isComplete("Marina Bay")).toBe(false);
  });

  it("compares street lines without punctuation or suffix spelling", () => {
    expect(streetKey("100 Hanover Street.")).toBe(streetKey("100 HANOVER ST"));
  });
});

describe("open-data stand-in", () => {
  const listing = { street: "Ring Rd", postcode: "02199" };

  it("uses the one numbered record with the same postcode on the same street", () => {
    expect(proposeStreet(listing, [{ street: "800 Ring Rd", postcode: "02199" }])).toEqual({ street: "800 Ring Rd", postcode: "02199" });
  });

  it("never uses a record from another postcode, another street, or one of two different numbers", () => {
    expect(proposeStreet(listing, [{ street: "800 Ring Rd", postcode: "02116" }])).toBeNull();
    expect(proposeStreet(listing, [{ street: "800 Boylston St", postcode: "02199" }])).toBeNull();
    expect(proposeStreet(listing, [{ street: "800 Ring Rd", postcode: "02199" }, { street: "100 Ring Rd", postcode: "02199" }])).toBeNull();
  });

  it("a landmark line may take the record's street, and a complete line is left alone", () => {
    expect(proposeStreet({ street: "Faneuil Hall Marketplace", postcode: "02109" }, [{ street: "4 S Market St", postcode: "02109" }])?.street).toBe("4 S Market St");
    expect(proposeStreet({ street: "653 Boylston St", postcode: "02116" }, [{ street: "651 Boylston St", postcode: "02116" }])).toBeNull();
  });
});
