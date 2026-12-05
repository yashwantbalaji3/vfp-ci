import type { MetadataRoute } from "next";
import { BRAND } from "@/config/brand";

/** Web app manifest: the owner's 192 and 512 px stamp icons, purpose "any" as the asset notes say. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND.tagline,
    start_url: "/discover",
    display: "standalone",
    background_color: BRAND.cream,
    theme_color: BRAND.green,
    icons: [
      { src: "/brand/plate-postcard-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/plate-postcard-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
