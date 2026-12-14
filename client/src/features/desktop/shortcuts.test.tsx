import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { isTypingTarget, shortcutFor, useShortcuts } from './shortcuts';

function Host({ handlers }: { handlers: Parameters<typeof useShortcuts>[0] }) {
  useShortcuts(handlers);
  return (
    <div>
      <input aria-label="field" />
      <textarea aria-label="area" />
      <select aria-label="pick">
        <option>a</option>
      </select>
      <div aria-label="editable" contentEditable suppressContentEditableWarning />
      <button>btn</button>
    </div>
  );
}

describe('shortcutFor', () => {
  const key = (k: string, init: KeyboardEventInit = {}) =>
    shortcutFor(new KeyboardEvent('keydown', { key: k, ...init }));
  it('maps the documented keys', () => {
    expect(key('/')).toBe('search');
    expect(key('n')).toBe('new');
    expect(key('j')).toBe('next');
    expect(key('k')).toBe('prev');
    expect(key('x')).toBe('toggle');
    expect(key('e')).toBe('edit');
    expect(key('?')).toBe('help');
    expect(key('Escape')).toBe('escape');
    expect(key('z', { metaKey: true })).toBe('undo');
    expect(key('z', { ctrlKey: true })).toBe('undo');
  });
  it('ignores other keys and modified letters', () => {
    expect(key('a')).toBeNull();
    expect(key('n', { ctrlKey: true })).toBeNull();
    expect(key('z', { metaKey: true, shiftKey: true })).toBeNull();
  });
});

describe('useShortcuts', () => {
  it('calls the handler for a key pressed outside a field', () => {
    const onNew = vi.fn();
    const { getByText } = render(<Host handlers={() => ({ new: onNew })} />);
    fireEvent.keyDown(getByText('btn'), { key: 'n' });
    expect(onNew).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(onNew).toHaveBeenCalledTimes(2);
  });

  it('is ignored while typing in an input, textarea, select or contenteditable', () => {
    const onNew = vi.fn();
    const onSearch = vi.fn();
    const { getByLabelText } = render(<Host handlers={() => ({ new: onNew, search: onSearch })} />);
    for (const label of ['field', 'area', 'pick', 'editable']) {
      fireEvent.keyDown(getByLabelText(label), { key: 'n' });
      fireEvent.keyDown(getByLabelText(label), { key: '/' });
    }
    expect(onNew).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('leaves keys alone when there is no handler, and cancels the default when there is', () => {
    const onNew = vi.fn();
    const { getByText } = render(<Host handlers={() => ({ new: onNew })} />);
    const other = new KeyboardEvent('keydown', { key: 'x', bubbles: true, cancelable: true });
    getByText('btn').dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    const mine = new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true });
    getByText('btn').dispatchEvent(mine);
    expect(mine.defaultPrevented).toBe(true);
  });

  it('is ignored while a dialog is open', () => {
    const onNew = vi.fn();
    render(<Host handlers={() => ({ new: onNew })} />);
    const d = document.createElement('dialog');
    d.setAttribute('open', '');
    document.body.appendChild(d);
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(onNew).not.toHaveBeenCalled();
    d.remove();
  });

  it('uses the latest handlers without re-subscribing', () => {
    const a = vi.fn();
    const b = vi.fn();
    const { rerender } = render(<Host handlers={() => ({ new: a })} />);
    rerender(<Host handlers={() => ({ new: b })} />);
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });
});

describe('isTypingTarget', () => {
  it('is false for buttons and null', () => {
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
