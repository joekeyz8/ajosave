import React from 'react';
import { render } from '@testing-library/react';
import CircleCard from '../CircleCard';

// Mock the theme provider so tests can control light/dark rendering deterministically.
const mockTheme = { mode: 'light' as 'light' | 'dark' };

jest.mock('../../../contexts/ThemeContext', () => ({
  useTheme: () => mockTheme,
}));

// Stable, deterministic props for snapshot rendering.
const mockCircle = {
  id: 'circle-123',
  name: 'Weekly Savings Circle',
  description: 'A friendly savings circle for the neighborhood.',
  contributionAmount: 100,
  currency: 'USD',
  frequency: 'weekly',
  currentRound: 3,
  totalRounds: 10,
  status: 'active',
  createdAt: '2024-01-15T00:00:00.000Z',
  nextPayoutDate: '2024-04-01T00:00:00.000Z',
  creatorId: 'user-1',
  memberCount: 4,
  maxMembers: 10,
};

const mockMembers = [
  {
    id: 'user-1',
    name: 'Alice Johnson',
    avatarUrl: null,
    role: 'creator',
    hasPaid: true,
    payoutOrder: 1,
  },
  {
    id: 'user-2',
    name: 'Bob Smith',
    avatarUrl: null,
    role: 'member',
    hasPaid: true,
    payoutOrder: 2,
  },
  {
    id: 'user-3',
    name: 'Carol Williams',
    avatarUrl: null,
    role: 'member',
    hasPaid: false,
    payoutOrder: 3,
  },
  {
    id: 'user-4',
    name: 'David Brown',
    avatarUrl: null,
    role: 'member',
    hasPaid: false,
    payoutOrder: 4,
  },
];

const baseProps = {
  circle: mockCircle,
  members: mockMembers,
  onJoin: jest.fn(),
  onView: jest.fn(),
};

describe('CircleCard snapshots', () => {
  beforeEach(() => {
    mockTheme.mode = 'light';
  });

  it('renders correctly in light mode', () => {
    const { container } = render(
      <div data-theme="light" className="theme-light">
        <CircleCard {...baseProps} />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly in dark mode', () => {
    mockTheme.mode = 'dark';
    const { container } = render(
      <div data-theme="dark" className="theme-dark">
        <CircleCard {...baseProps} />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly with showJoin enabled in light mode', () => {
    const { container } = render(
      <div data-theme="light" className="theme-light">
        <CircleCard {...baseProps} showJoin />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly with showJoin enabled in dark mode', () => {
    mockTheme.mode = 'dark';
    const { container } = render(
      <div data-theme="dark" className="theme-dark">
        <CircleCard {...baseProps} showJoin />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly with showJoin disabled in light mode', () => {
    const { container } = render(
      <div data-theme="light" className="theme-light">
        <CircleCard {...baseProps} showJoin={false} />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly with showJoin disabled in dark mode', () => {
    mockTheme.mode = 'dark';
    const { container } = render(
      <div data-theme="dark" className="theme-dark">
        <CircleCard {...baseProps} showJoin={false} />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly when the circle is full', () => {
    const fullCircle = {
      ...mockCircle,
      memberCount: 10,
      maxMembers: 10,
    };
    const { container } = render(
      <div data-theme="light" className="theme-light">
        <CircleCard {...baseProps} circle={fullCircle} showJoin />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders correctly when the circle is completed', () => {
    const completedCircle = {
      ...mockCircle,
      status: 'completed',
      currentRound: 10,
    };
    const { container } = render(
      <div data-theme="light" className="theme-light">
        <CircleCard {...baseProps} circle={completedCircle} />
      </div>
    );
    expect(container.firstChild).toMatchSnapshot();
  });
});