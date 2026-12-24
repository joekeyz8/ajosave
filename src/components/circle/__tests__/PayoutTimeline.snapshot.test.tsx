import React from 'react';
import { render } from '@testing-library/react';
import { ThemeProvider } from 'styled-components';

import PayoutTimeline from '../PayoutTimeline';
import { lightTheme, darkTheme } from '../../../styles/theme';

// Deterministic fixtures so snapshots stay stable across runs.
const FIXED_NOW = new Date('2024-01-15T12:00:00.000Z');

const members = [
  {
    id: 'member-1',
    name: 'Alice Anderson',
    avatarUrl: 'https://example.com/avatars/alice.png',
    payoutDate: '2024-01-01T00:00:00.000Z',
    status: 'completed',
    isCurrentUser: false,
  },
  {
    id: 'member-2',
    name: 'Bob Brown',
    avatarUrl: 'https://example.com/avatars/bob.png',
    payoutDate: '2024-01-15T00:00:00.000Z',
    status: 'current',
    isCurrentUser: true,
  },
  {
    id: 'member-3',
    name: 'Carol Clark',
    avatarUrl: 'https://example.com/avatars/carol.png',
    payoutDate: '2024-02-01T00:00:00.000Z',
    status: 'upcoming',
    isCurrentUser: false,
  },
  {
    id: 'member-4',
    name: 'David Davis',
    avatarUrl: 'https://example.com/avatars/david.png',
    payoutDate: '2024-02-15T00:00:00.000Z',
    status: 'upcoming',
    isCurrentUser: false,
  },
];

const circle = {
  id: 'circle-1',
  name: 'Monthly Savers',
  currency: 'USD',
  payoutAmount: 500,
  payoutFrequency: 'monthly',
  currentRound: 2,
  totalRounds: members.length,
};

const themes = [
  ['light', lightTheme],
  ['dark', darkTheme],
] as const;

const renderWithTheme = (ui: React.ReactElement, theme: typeof lightTheme) =>
  render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);

describe('PayoutTimeline snapshots', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe.each(themes)('%s theme', (_themeName, theme) => {
    it('renders past, current, and upcoming states', () => {
      const { container } = renderWithTheme(
        <PayoutTimeline
          circle={circle}
          members={members}
          currentDate={FIXED_NOW}
        />,
        theme,
      );

      expect(container.firstChild).toMatchSnapshot();
    });

    it('renders the "You" badge for the current user', () => {
      const { getByText, container } = renderWithTheme(
        <PayoutTimeline
          circle={circle}
          members={members}
          currentDate={FIXED_NOW}
        />,
        theme,
      );

      expect(getByText('You')).toBeInTheDocument();
      expect(container.firstChild).toMatchSnapshot();
    });

    it('renders the loading skeleton', () => {
      const { container } = renderWithTheme(
        <PayoutTimeline
          circle={circle}
          members={members}
          currentDate={FIXED_NOW}
          isLoading
        />,
        theme,
      );

      expect(container.firstChild).toMatchSnapshot();
    });

    it('renders the collapsed overflow state', () => {
      const { container } = renderWithTheme(
        <PayoutTimeline
          circle={circle}
          members={members}
          currentDate={FIXED_NOW}
          maxVisible={2}
          expanded={false}
        />,
        theme,
      );

      expect(container.firstChild).toMatchSnapshot();
    });

    it('renders the expanded overflow state', () => {
      const { container } = renderWithTheme(
        <PayoutTimeline
          circle={circle}
          members={members}
          currentDate={FIXED_NOW}
          maxVisible={2}
          expanded
        />,
        theme,
      );

      expect(container.firstChild).toMatchSnapshot();
    });
  });
});