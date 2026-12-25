// Text that stands in HTML or XML → the text itself: "Tips &#038; tricks &#8211; <em>new</em>" → "Tips & tricks – new".
import { treeOf } from './html.js';

const text = (n: any): string => (n.nodeName === '#text' ? n.value : (n.childNodes ?? []).map(text).join(''));
const plain = (s: string): string => { try { return text(treeOf(s)); } catch { return text(treeOf(s.replace(/<[^<>]*>?/g, ' '))); } };
export const decodeHtml = (s: string): string => (/[&<]/.test(s) ? plain(s) : s).replace(/\s+/g, ' ').trim();
