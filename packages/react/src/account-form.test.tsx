import { createCanopyDirectClient } from "@canopy-io/browser";
import type * as Browser from "@canopy-io/browser/account-form";
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { AccountForm } from "./account-form.js";
import { SESSION_ENDED_EVENT } from "./account-form-entry.js";
import { BASE, COMPANY, FakeDirectApi, KEY } from "./fake-direct-api.js";

/** Every form mounted, and its handle's `unmount` as a spy. */
const mounts = vi.hoisted(
  () =>
    [] as {
      options: Browser.MountAccountOptions;
      handle: Browser.AccountFormHandle;
      unmount: Mock<() => void>;
    }[],
);

vi.mock("@canopy-io/browser/account-form", async (importOriginal) => {
  const actual = await importOriginal<typeof Browser>();

  return {
    ...actual,
    mountAccount: (
      element: HTMLElement,
      options: Browser.MountAccountOptions,
    ): Browser.AccountFormHandle => {
      const handle = actual.mountAccount(element, options);
      const unmount = vi.fn(handle.unmount.bind(handle));

      handle.unmount = unmount;
      mounts.push({ options, handle, unmount });

      return handle;
    },
  };
});

/** The six reads the security settings are drawn from. */
const OVERVIEW = [
  "me/security",
  "me",
  "mfa/factors",
  "mfa/trusted-devices",
  "sessions",
  "social-links",
];

let api: FakeDirectApi;

beforeEach(() => {
  history.replaceState(null, "", "/");
  api = new FakeDirectApi();
  mounts.length = 0;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

function element(): HTMLElement {
  return document.getElementById("account") as HTMLElement;
}

/** The screen the form mounted last shows now. */
function screen(): Browser.AccountScreen | null | undefined {
  return mounts.at(-1)?.handle.screen;
}

/** The form's roots inside the element. */
function forms(): HTMLElement[] {
  return Array.from(element().querySelectorAll<HTMLElement>(".hp-root"));
}

describe("AccountForm", () => {
  it("says the session has ended with nobody signed in on the page's server, sending nothing for it", async () => {
    const onSessionEnded = vi.fn();
    const client = createCanopyDirectClient({
      publishableKey: KEY,
      baseUrl: `${location.origin}/auth/direct`,
      publicBaseUrl: BASE,
      session: "server",
      identity: null,
      fetch: api.fetch,
    });

    render(
      <AccountForm
        client={client}
        id="account"
        onSessionEnded={onSessionEnded}
      />,
    );
    await settle();

    expect(onSessionEnded).toHaveBeenCalledWith({ reason: "ended" });
    expect([...api.requests].sort()).toEqual(
      ["config", "config/css", "config/text?language=en"].sort(),
    );
  });

  it("mounts once and draws the security settings inside its element, for the signed-in person", async () => {
    render(
      <AccountForm
        client={api.accountClient()}
        id="account"
        className="panel"
        style={{ maxWidth: 640 }}
      />,
    );
    await settle();

    expect(mounts).toHaveLength(1);
    expect(element().className).toBe("panel");
    expect(element().style.maxWidth).toBe("640px");
    expect(forms()).toHaveLength(1);
    expect(screen()).toBe("security");
    expect([...api.requests].sort()).toEqual(
      ["config", "config/text?language=en", "config/css", ...OVERVIEW].sort(),
    );
  });

  it("passes every option the form takes", async () => {
    const onSessionEnded = vi.fn();
    const onScreenChange = vi.fn();
    const client = api.accountClient();

    render(
      <AccountForm
        client={client}
        id="account"
        language="ar"
        initialScreen="profile"
        appearance={{ "--hp-button-radius": "999px" }}
        returnUrl="https://app.acme.test/account"
        onSessionEnded={onSessionEnded}
        onScreenChange={onScreenChange}
      />,
    );
    await settle();

    const options = mounts[0]?.options;

    expect(options).toMatchObject({
      client,
      language: "ar",
      initialScreen: "profile",
      appearance: { "--hp-button-radius": "999px" },
      returnUrl: "https://app.acme.test/account",
    });
    expect(screen()).toBe("profile");
    expect(forms()[0]?.dir).toBe("rtl");
    expect(forms()[0]?.style.getPropertyValue("--hp-button-radius")).toBe(
      "999px",
    );
    expect(onScreenChange).toHaveBeenCalledWith("profile");
  });

  it("sends no request and does not mount again when it renders with the same inputs", async () => {
    const client = api.accountClient();
    const { rerender } = render(
      <AccountForm
        client={client}
        id="account"
        language="en"
        appearance={{ "--hp-button-radius": "999px" }}
        onSessionEnded={() => undefined}
        onScreenChange={() => undefined}
      />,
    );

    await settle();

    const requests = api.requests.length;
    const form = forms()[0];

    for (let i = 0; i < 3; i += 1) {
      // New callbacks and a new appearance object with the same tokens.
      rerender(
        <AccountForm
          client={client}
          id="account"
          language="en"
          appearance={{ "--hp-button-radius": "999px" }}
          onSessionEnded={() => undefined}
          onScreenChange={() => undefined}
        />,
      );
      await settle();
    }

    expect(requests).toBeGreaterThan(0);
    expect(api.requests).toHaveLength(requests);
    expect(mounts).toHaveLength(1);
    expect(forms()).toEqual([form]);
  });

  it("shows another language and screen where it stands, without mounting again", async () => {
    const client = api.accountClient();
    const { rerender } = render(<AccountForm client={client} id="account" />);

    await settle();

    const form = forms()[0];

    rerender(<AccountForm client={client} id="account" language="ar" />);
    await settle();

    expect(api.requests.at(-1)).toBe("config/text?language=ar");
    expect(form?.dir).toBe("rtl");

    rerender(
      <AccountForm
        client={client}
        id="account"
        language="ar"
        initialScreen="profile"
      />,
    );
    await settle();

    expect(screen()).toBe("profile");
    expect(api.requests.at(-1)).toBe("me");
    expect(mounts).toHaveLength(1);
    expect(forms()).toEqual([form]);
  });

  it("opens on the screen asked for before the first one was drawn", async () => {
    const client = api.accountClient();
    const { rerender } = render(<AccountForm client={client} id="account" />);

    rerender(
      <AccountForm client={client} id="account" initialScreen="profile" />,
    );
    await settle();

    expect(screen()).toBe("profile");
    expect(mounts).toHaveLength(1);
  });

  it("mounts again, once, for another client, appearance or return URL", async () => {
    const { rerender } = render(
      <AccountForm client={api.accountClient()} id="account" />,
    );

    await settle();

    const client = api.accountClient();

    rerender(<AccountForm client={client} id="account" />);
    await settle();

    expect(mounts).toHaveLength(2);
    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);

    rerender(
      <AccountForm
        client={client}
        id="account"
        appearance={{ "--hp-button-radius": "0" }}
      />,
    );
    await settle();

    expect(mounts).toHaveLength(3);
    expect(forms()[0]?.style.getPropertyValue("--hp-button-radius")).toBe("0");

    rerender(
      <AccountForm
        client={client}
        id="account"
        appearance={{ "--hp-button-radius": "0" }}
        returnUrl="https://app.acme.test/account"
      />,
    );
    await settle();

    expect(mounts).toHaveLength(4);
    expect(mounts[3]?.options.returnUrl).toBe("https://app.acme.test/account");
    expect(forms()).toHaveLength(1);
  });

  it("creates its own client from a key, mounts again for another base URL, and says when nobody is signed in", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const onSessionEnded = vi.fn();
    const events: unknown[] = [];
    const { rerender } = render(
      <AccountForm
        publishableKey={KEY}
        baseUrl={location.origin}
        id="account"
        onSessionEnded={onSessionEnded}
      />,
    );

    element().addEventListener(SESSION_ENDED_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });
    await settle();

    // The browser's own session is restored once; this stand-in has none.
    expect(api.requests.filter((route) => route === "refresh")).toHaveLength(1);
    expect(onSessionEnded).toHaveBeenCalledWith({ reason: "ended" });
    expect(events).toEqual([{ reason: "ended" }]);
    expect(screen()).toBe("session-ended");
    // Settled signed out, it reads none of the account.
    expect(api.requests.filter((route) => OVERVIEW.includes(route))).toEqual(
      [],
    );

    const requests = api.requests.length;

    rerender(
      <AccountForm
        publishableKey={KEY}
        baseUrl={location.origin}
        id="account"
        onSessionEnded={onSessionEnded}
      />,
    );
    await settle();

    expect(api.requests).toHaveLength(requests);
    expect(mounts).toHaveLength(1);

    rerender(
      <AccountForm
        publishableKey={KEY}
        baseUrl={`${location.origin}/`}
        id="account"
        onSessionEnded={onSessionEnded}
      />,
    );
    await settle();

    expect(mounts).toHaveLength(2);
    expect(forms()).toHaveLength(1);
  });

  it("calls the session-ended callback it was last given, and the event bubbles out of its element", async () => {
    const client = api.accountClient();
    const first = vi.fn();
    const second = vi.fn();
    const events: unknown[] = [];
    const { rerender } = render(
      <AccountForm client={client} id="account" onSessionEnded={first} />,
    );

    element().addEventListener(SESSION_ENDED_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });
    await settle();
    rerender(
      <AccountForm client={client} id="account" onSessionEnded={second} />,
    );
    await settle();

    // The page's server ends the session: the client signs out.
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))),
    );
    await act(async () => {
      await client.signOut().catch(() => undefined);
    });
    await settle();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({ reason: "ended" });
    expect(events).toEqual([{ reason: "ended" }]);
    expect(mounts).toHaveLength(1);
  });

  it("shows the fallback until the first screen is drawn", async () => {
    render(
      <AccountForm
        client={api.accountClient()}
        id="account"
        fallback={<span>loading</span>}
      />,
    );

    expect(element().textContent).toBe("loading");

    await settle();

    expect(element().textContent).not.toContain("loading");
    expect(forms()).toHaveLength(1);
  });

  it("takes the form and its stylesheet out when it unmounts", async () => {
    const { unmount } = render(
      <AccountForm client={api.accountClient()} id="account" />,
    );

    await settle();

    const host = element();

    expect(document.head.querySelectorAll("style")).toHaveLength(1);

    unmount();

    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".hp-root")).toBeNull();
    expect(document.head.querySelectorAll("style")).toHaveLength(0);
  });

  it("leaves one form under StrictMode", async () => {
    const { unmount } = render(
      <StrictMode>
        <AccountForm client={api.accountClient()} id="account" />
      </StrictMode>,
    );

    await settle();

    expect(forms()).toHaveLength(1);
    expect(document.head.querySelectorAll("style")).toHaveLength(1);

    unmount();

    expect(document.head.querySelectorAll("style")).toHaveLength(0);

    for (const each of mounts) {
      expect(each.unmount).toHaveBeenCalledTimes(1);
    }
  });
});

describe("AccountForm and the Environment's sign-up fields", () => {
  it("saves an answer from the Profile tab at the version it read, and says it saved", async () => {
    api.ownFields = [COMPANY];
    api.answers = { company: "Initech" };
    render(
      <AccountForm
        client={api.accountClient()}
        id="account"
        initialScreen="profile"
      />,
    );
    await settle();

    const company = element().querySelector<HTMLInputElement>(
      'input[name="profile[company]"]',
    ) as HTMLInputElement;

    expect(company.value).toBe("Initech");

    company.value = "Acme";
    company.dispatchEvent(new Event("input", { bubbles: true }));
    company.form?.requestSubmit();
    await settle();

    expect(api.sent.at(-1)).toEqual({
      route: "me",
      method: "PATCH",
      body: {
        first_name: "Ada",
        last_name: "Lovelace",
        profile: { company: "Acme" },
      },
      ifMatch: "1",
    });
    expect(element().querySelector(".hp-save-bar")?.className).toContain(
      "hp-save-bar--saved",
    );
    expect(
      element()
        .querySelector('input[name="profile[company]"]')
        ?.getAttribute("data-hp-saved"),
    ).toBe("Acme");
  });
});
