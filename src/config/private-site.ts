/** Addresses a signed-out visitor may open while the owner-only hosted test is on (FLAGS.privateSite, docs/108 section 5). */
export const PRIVATE_SITE_OPEN = /^\/(login|auth\/callback|auth\/signout|privacy|terms|health|icon\.svg|robots\.txt)(\/|$)/;
