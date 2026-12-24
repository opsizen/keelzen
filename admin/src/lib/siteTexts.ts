/** Of the texts that a site shows by itself (src/i18n/locales of the server) the admin needs a few: the days, the hours, the foot and the page for a
 *  wrong address. The build (vite.config.ts) keeps only these, in every language. */
export const SITE_TEXTS = /^(days\.\w+|hours|closed|rights|not_found\.(title|body|back))$/;
