/** Of the texts that a site shows by itself (src/i18n/locales of the server) the admin needs a few: the days, the hours, the foot, the pages for a
 *  wrong address and for what is gone, the name of the page where buyers get their downloads again, what a preview says of a video or a map, the answers of a form and what a new section starts with. The build
 *  (vite.config.ts) keeps only these, in every language. */
export const SITE_TEXTS = /^(days\.\w+|hours|closed|rights|downloads_again|not_found\.(title|body|back)|gone\.(title|body)|frame|form\.(sent|error|error_call)|starter\.(title|text))$/;
