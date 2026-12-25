/** Of the texts that a site shows by itself (src/i18n/locales of the server) the admin needs a few: the days, the hours, the foot, the page for a
 *  wrong address, what a preview says of a video or a map, the answers of a form and what a new section starts with. The build (vite.config.ts) keeps
 *  only these, in every language. */
export const SITE_TEXTS = /^(days\.\w+|hours|closed|rights|not_found\.(title|body|back)|frame|form\.(sent|error|error_call)|starter\.(title|text))$/;
