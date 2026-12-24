import {
  enqueueOperation,
  getQueuedOperations,
  replayQueuedOperations,
} from "../offlineQueue";

describe("offlineQueue (issue #404)", () => {
  beforeEach(() => localStorage.clear());

  it("persists queued operations", () => {
    enqueueOperation({ kind: "join", url: "/api/v1/circles/c1/join", method: "POST" });
    expect(getQueuedOperations()).toHaveLength(1);
  });

  it("replays and removes successful operations, keeps 5xx ones", async () => {
    enqueueOperation({ kind: "join", url: "/ok", method: "POST" });
    enqueueOperation({ kind: "contribute", url: "/fail", method: "POST", body: { a: 1 } });
    const fetchImpl = jest.fn(async (url: string) =>
      ({ ok: url === "/ok", status: url === "/ok" ? 200 : 503 }) as Response,
    ) as unknown as typeof fetch;

    const replayed = await replayQueuedOperations(fetchImpl);

    expect(replayed).toBe(1);
    expect(getQueuedOperations().map((o) => o.url)).toEqual(["/fail"]);
  });
});
