import DOMPurify from 'dompurify';
import { marked } from 'marked';

let hooked = false;

/** Notes markdown to sanitised HTML. Links open in a new tab without leaking the opener. */
export function renderNotes(md: string): string {
  if (!hooked) {
    hooked = true;
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }
  const html = marked.parse(md, { async: false, gfm: true, breaks: true });
  return DOMPurify.sanitize(html);
}
