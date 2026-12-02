// @vitest-environment node
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SignInForm } from "./sign-in-form";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SignInForm on the server", () => {
  it("renders its element and the fallback, touches no browser global and sends nothing", () => {
    const fetch = vi.fn();

    vi.stubGlobal("fetch", fetch);

    const html = renderToString(
      <SignInForm
        publishableKey="pk_test_1"
        canopyOrigin="https://canopy.test"
        directPath="/auth/direct"
        identity={null}
        className="panel"
        fallback={<span>loading</span>}
      />,
    );

    expect(typeof window).toBe("undefined");
    expect(html).toBe('<div class="panel"><span>loading</span></div>');
    expect(fetch).not.toHaveBeenCalled();
  });
});
