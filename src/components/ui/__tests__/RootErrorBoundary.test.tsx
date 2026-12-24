import { render, screen } from "@testing-library/react";
import { RootErrorBoundary, isNextNavigationError } from "../RootErrorBoundary";

jest.mock("@sentry/nextjs", () => ({
  withScope: (fn: (s: unknown) => void) =>
    fn({ setTag: jest.fn(), setExtra: jest.fn(), setLevel: jest.fn() }),
  captureException: jest.fn(() => "evt-1"),
}));

function Boom(): JSX.Element {
  throw new Error("provider exploded");
}

describe("RootErrorBoundary (issue #407)", () => {
  beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => (console.error as jest.Mock).mockRestore());

  it("shows the fallback with logo, message and Reload button", () => {
    render(
      <RootErrorBoundary>
        <Boom />
      </RootErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("provider exploded")).toBeInTheDocument();
    expect(screen.getByText("STELLAR")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("recognises Next.js navigation throws", () => {
    expect(isNextNavigationError({ digest: "NEXT_NOT_FOUND" })).toBe(true);
    expect(isNextNavigationError({ digest: "NEXT_REDIRECT;replace;/login;307;" })).toBe(true);
    expect(isNextNavigationError({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(true);
    expect(isNextNavigationError(new Error("x"))).toBe(false);
  });
});
