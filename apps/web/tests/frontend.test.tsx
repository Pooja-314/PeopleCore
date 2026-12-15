import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LoginPage from '../src/app/login/page';
import AssistantPage from '../src/app/(dashboard)/assistant/page';
import * as apiModule from '../src/lib/api';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    login: vi.fn().mockResolvedValue(undefined),
    user: { id: 'u-1', role: 'EMPLOYEE', firstName: 'Alice', lastName: 'Smith', permissions: ['ai:query'] },
    loading: false,
    can: (perm: string) => perm === 'ai:query',
  }),
}));

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('PeopleCore Frontend Login & Role Selector (Assessment 01 & 12)', () => {
  it('renders PeopleCore branding and all 5 demo role presets', () => {
    render(<LoginPage />);
    expect(screen.getByText('Sign in to PeopleCore')).toBeInTheDocument();
    expect(screen.getByText('Administrator')).toBeInTheDocument();
    expect(screen.getByText('HR Officer')).toBeInTheDocument();
    expect(screen.getByText('Payroll Specialist')).toBeInTheDocument();
    expect(screen.getByText('Manager')).toBeInTheDocument();
    expect(screen.getByText('Employee')).toBeInTheDocument();
  });

  it('updates email field when selecting Payroll Specialist demo preset', () => {
    render(<LoginPage />);
    fireEvent.click(screen.getByText('Payroll Specialist'));
    const emailInput = screen.getByDisplayValue('payroll@peoplecore.local');
    expect(emailInput).toBeInTheDocument();
  });
});

describe('F-04: AI Assistant Conversation History UI', () => {
  it('renders persisted conversations and loads messages when a conversation is selected', async () => {
    vi.spyOn(apiModule, 'apiRequest').mockResolvedValueOnce([
      {
        id: 'conv-1',
        title: 'Annual leave carry-forward inquiry',
        messages: [
          { id: 'm1', role: 'USER', content: 'How many days carry forward?' },
          { id: 'm2', role: 'ASSISTANT', content: 'Up to 5 unused days carry forward.', sourcesJson: [] },
        ],
      },
    ]);

    renderWithQuery(<AssistantPage />);
    const convBtn = await screen.findByText('Annual leave carry-forward inquiry');
    expect(convBtn).toBeInTheDocument();

    fireEvent.click(convBtn);
    await waitFor(() => {
      expect(screen.getByText('How many days carry forward?')).toBeInTheDocument();
      expect(screen.getByText('Up to 5 unused days carry forward.')).toBeInTheDocument();
    });
  });

  it('renders empty state and error state gracefully for conversation history', async () => {
    vi.spyOn(apiModule, 'apiRequest').mockResolvedValueOnce([]);
    renderWithQuery(<AssistantPage />);
    expect(await screen.findByText('No previous conversations yet.')).toBeInTheDocument();

    vi.spyOn(apiModule, 'apiRequest').mockRejectedValueOnce(new Error('Network error'));
    renderWithQuery(<AssistantPage />);
    expect(await screen.findByText('Failed to load conversation history.')).toBeInTheDocument();
  });
});
