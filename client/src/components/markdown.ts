import { marked } from 'marked';
import DOMPurify from 'dompurify';

let hooked = false;

/** Markdown to sanitised HTML. Links open in a new tab; form controls are dropped. */
export function renderMarkdown(src: string): string {
  if (!hooked) {
    hooked = true;
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'A') {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    });
  }
  const html = marked.parse(src, { async: false, breaks: true, gfm: true });
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select'],
  });
}
