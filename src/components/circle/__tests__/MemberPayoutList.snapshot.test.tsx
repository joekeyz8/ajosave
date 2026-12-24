import React from 'react';
import { render } from '@testing-library/react';
import MemberPayoutList from '../MemberPayoutList';

jest.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'light', resolvedTheme: 'light' }),
}));

const originalFetch = global.fetch;

const mockReputationFetch = () => {
  const fetchMock = jest.fn((input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const match = url.match(/\/reputation\/([^/?]+)/);
    const address = match ? decodeURIComponent(match[1]) : 'unknown';
    const scores: Record<string, number> = {
      'GACTIVE1': 92,
      'GACTIVE2': 78,
      'GPENDING1': 41,
      'GPENDING2': 0,
    };
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ address, score: scores[address] ?? 50 }),
    } as Response);
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
};

const activeMembers = [
  { address: 'GACTIVE1', joinedAt: '2024-01-01T00:00:00.000Z', status: 'active' as const },
  { address: 'GACTIVE2', joinedAt: '2024-02-01T00:00:00.000Z', status: 'active' as const },
];

const pendingMembers = [
  { address: 'GPENDING1', joinedAt: '2024-03-01T00:00:00.000Z', status: 'pending' as const },
  { address: 'GPENDING2', joinedAt: '2024-03-15T00:00:00.000Z', status: 'pending' as const },
];

const allMembers = [...activeMembers, ...pendingMembers];

const baseProps = {
  circleId: 'circle-123',
  members: allMembers,
  currentUserAddress: 'GACTIVE1',
  adminAddress: 'GACTIVE1',
  orderSeed: 'seed-abc-123',
  isRandomizedOrder: true,
  onShuffleOrder: jest.fn(),
};

describe('MemberPayoutList snapshots', () => {
  beforeEach(() => {
    mockReputationFetch();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  it('renders active and pending members with badges in light theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList {...baseProps} theme="light" />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders active and pending members with badges in dark theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList {...baseProps} theme="dark" />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders admin and you badges for the current user in light theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        currentUserAddress="GACTIVE1"
        adminAddress="GACTIVE1"
        theme="light"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders admin and you badges for the current user in dark theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        currentUserAddress="GACTIVE1"
        adminAddress="GACTIVE1"
        theme="dark"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders randomized-order seed messaging in light theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        isRandomizedOrder
        orderSeed="seed-abc-123"
        theme="light"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('renders randomized-order seed messaging in dark theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        isRandomizedOrder
        orderSeed="seed-abc-123"
        theme="dark"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('shows the creator shuffle button when the current user is the creator in light theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        currentUserAddress="GACTIVE1"
        creatorAddress="GACTIVE1"
        onShuffleOrder={jest.fn()}
        theme="light"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('shows the creator shuffle button when the current user is the creator in dark theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        currentUserAddress="GACTIVE1"
        creatorAddress="GACTIVE1"
        onShuffleOrder={jest.fn()}
        theme="dark"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('hides the creator shuffle button for non-creators in light theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        currentUserAddress="GACTIVE2"
        creatorAddress="GACTIVE1"
        onShuffleOrder={jest.fn()}
        theme="light"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });

  it('hides the creator shuffle button for non-creators in dark theme', async () => {
    const { container, findByText } = render(
      <MemberPayoutList
        {...baseProps}
        currentUserAddress="GACTIVE2"
        creatorAddress="GACTIVE1"
        onShuffleOrder={jest.fn()}
        theme="dark"
      />,
    );
    await findByText('GACTIVE1');
    expect(container.firstChild).toMatchSnapshot();
  });
});