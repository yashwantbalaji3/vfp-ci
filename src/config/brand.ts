/**
 * The product name and brand assets live in exactly one place. Plate Postcard is the owner's final product name
 * (2 Dec 2026, APPROVALS A-1202-2233); the project was formerly called "Vegetarian Food Platform", which remains
 * in technical identifiers (repository, database, environment) on purpose. The name is the product brand, not the
 * legal identity of the website operator (see src/content/legal.ts).
 */
export const BRAND = {
  name: process.env.NEXT_PUBLIC_APP_NAME || "Plate Postcard",
  tagline: "Find vegetarian food you want to eat, and see what is known about it.",
  /** Official artwork supplied by the owner (originals in design/brand/plate-postcard/). */
  wordmark: { src: "/brand/plate-postcard-wordmark-480.png", src2x: "/brand/plate-postcard-wordmark-960.png", width: 480, height: 160 },
  stacked: { src: "/brand/plate-postcard-stacked-256.png", src2x: "/brand/plate-postcard-stacked-512.png", width: 256, height: 256 },
  /** Colours measured from the artwork: the stamp green and the cream of the square logos. */
  green: "#0f4e2e",
  cream: "#fdf4e0",
} as const;
