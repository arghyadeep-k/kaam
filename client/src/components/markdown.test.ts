import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('renders markdown and strips scripts', () => {
    const html = renderMarkdown('**bold** <script>alert(1)</script> [x](https://e.com)');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).not.toContain('<script');
  });

  it('opens links in a new tab without leaking the opener, every time it is called', () => {
    for (let i = 0; i < 3; i++) {
      const html = renderMarkdown('[x](https://e.com)');
      expect(html.match(/target="_blank"/g)).toHaveLength(1);
      expect(html).toContain('rel="noopener noreferrer"');
    }
  });

  it('drops form controls but keeps their text', () => {
    const html = renderMarkdown(
      '<form action="/x"><input name="a"><button>Go</button><textarea>t</textarea><select><option>o</option></select></form> after',
    );
    for (const tag of ['<form', '<input', '<button', '<textarea', '<select']) {
      expect(html).not.toContain(tag);
    }
    expect(html).toContain('after');
  });

  it('strips event handlers and javascript: links', () => {
    const html = renderMarkdown('<img src=x onerror="alert(1)"> [a](javascript:alert(1))');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
  });
});
