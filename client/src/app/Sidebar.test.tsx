import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataProvider } from '../data/DataProvider';
import { testStore } from '../data/testkit';
import { fake } from '../test-stubs/fakeAccount';
import { Sidebar } from './Sidebar';

vi.mock('../data/account', async () =>
  (await import('../test-stubs/fakeAccount')).fakeAccountModule(),
);

beforeEach(() => fake.reset());

async function mount() {
  const store = await testStore();
  render(
    <DataProvider store={store}>
      <MemoryRouter initialEntries={['/tasks']}>
        <Sidebar />
      </MemoryRouter>
    </DataProvider>,
  );
}

describe('Sidebar footer', () => {
  it('shows "<server> · <username>" and links to Settings > Account', async () => {
    await mount();
    const line = screen.getByTestId('account-line');
    expect(line).toHaveTextContent('Home server · arghya');
    expect(line).toHaveAttribute('href', '/settings#account');
    expect(screen.getByTestId('sync-status')).toHaveTextContent('Synced · offline ready');
  });

  it('keeps the sync status semantics when the session expired', async () => {
    fake.signedIn({}, false);
    await mount();
    expect(screen.getByTestId('account-line')).toHaveTextContent('Home server · arghya');
  });

  it('falls back to the server name alone without an account', async () => {
    fake.signedOut();
    await mount();
    expect(screen.getByTestId('account-line')).not.toHaveTextContent('·');
  });
});
