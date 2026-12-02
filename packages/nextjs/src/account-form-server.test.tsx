// @vitest-environment node
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountForm } from "./account-form";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AccountForm on the server", () => {
  it("renders its element and the fallback, touches no browser global and sends nothing", () => {
    const fetch = vi.fn();

    vi.stubGlobal("fetch", fetch);

    const html = renderToString(
      <AccountForm
        publishableKey="pk_test_1"
        canopyOrigin="https://canopy.test"
        directPath="/auth/direct"
        identity={{
          id: "identity_1",
          email: "maya@acme.io",
          first_name: "Maya",
          last_name: "Chen",
        }}
        className="panel"
        fallback={<span>loading</span>}
      />,
    );

    expect(typeof window).toBe("undefined");
    expect(html).toBe('<div class="panel"><span>loading</span></div>');
    expect(fetch).not.toHaveBeenCalled();
  });
});
