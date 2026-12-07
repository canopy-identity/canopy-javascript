import type * as Browser from "@canopy-io/browser/sign-in-form";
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

import { BASE, COMPANY, FakeDirectApi, KEY } from "./fake-direct-api.js";
import { SignInForm } from "./sign-in-form.js";

/** Every form mounted, and its handle's `unmount` as a spy. */
const mounts = vi.hoisted(
  () =>
    [] as { options: Browser.MountSignInOptions; unmount: Mock<() => void> }[],
);

vi.mock("@canopy-io/browser/sign-in-form", async (importOriginal) => {
  const actual = await importOriginal<typeof Browser>();

  return {
    ...actual,
    mountSignIn: (
      element: HTMLElement,
      options: Browser.MountSignInOptions,
    ): Browser.SignInFormHandle => {
      const handle = actual.mountSignIn(element, options);
      const unmount = vi.fn(handle.unmount.bind(handle));

      handle.unmount = unmount;
      mounts.push({ options, unmount });

      return handle;
    },
  };
});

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
  return document.getElementById("sign-in") as HTMLElement;
}

/** The form's roots inside the element. */
function forms(): HTMLElement[] {
  return Array.from(element().querySelectorAll<HTMLElement>(".hp-root"));
}

describe("SignInForm", () => {
  it("mounts once and draws the form inside its element", async () => {
    render(
      <SignInForm
        client={api.client()}
        id="sign-in"
        className="panel"
        style={{ maxWidth: 400 }}
      />,
    );
    await settle();

    expect(mounts).toHaveLength(1);
    expect(element().className).toBe("panel");
    expect(element().style.maxWidth).toBe("400px");
    expect(forms()).toHaveLength(1);
    expect(forms()[0]?.dataset["page"]).toBe("login");
  });

  it("sends no request and does not mount again when it renders with the same inputs", async () => {
    const client = api.client();
    const { rerender } = render(
      <SignInForm
        client={client}
        id="sign-in"
        language="en"
        appearance={{ "--hp-button-radius": "999px" }}
        onSignedIn={() => undefined}
        onScreenChange={() => undefined}
      />,
    );

    await settle();

    const requests = api.requests.length;
    const form = forms()[0];

    for (let i = 0; i < 3; i += 1) {
      // New callbacks and a new appearance object with the same tokens.
      rerender(
        <SignInForm
          client={client}
          id="sign-in"
          language="en"
          appearance={{ "--hp-button-radius": "999px" }}
          onSignedIn={() => undefined}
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

  it("does the same when it creates its own client from a key", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const { rerender } = render(
      <SignInForm publishableKey={KEY} baseUrl={BASE} id="sign-in" />,
    );

    await settle();

    const requests = api.requests.length;

    rerender(<SignInForm publishableKey={KEY} baseUrl={BASE} id="sign-in" />);
    await settle();

    expect(requests).toBeGreaterThan(0);
    expect(api.requests).toHaveLength(requests);
    expect(mounts).toHaveLength(1);
    expect(forms()).toHaveLength(1);
  });

  it("shows another language and screen where it stands, without mounting again", async () => {
    const client = api.client();
    const { rerender } = render(<SignInForm client={client} id="sign-in" />);

    await settle();

    const form = forms()[0];

    rerender(<SignInForm client={client} id="sign-in" language="ar" />);
    await settle();

    expect(api.requests.at(-1)).toBe("config/text?language=ar");
    expect(form?.dir).toBe("rtl");

    rerender(
      <SignInForm
        client={client}
        id="sign-in"
        language="ar"
        initialScreen="sign-up"
      />,
    );
    await settle();

    expect(form?.dataset["page"]).toBe("register");
    expect(mounts).toHaveLength(1);
    expect(forms()).toEqual([form]);
  });

  it("opens on the screen asked for before the first one was drawn", async () => {
    const client = api.client();
    const { rerender } = render(<SignInForm client={client} id="sign-in" />);

    rerender(
      <SignInForm client={client} id="sign-in" initialScreen="sign-up" />,
    );
    await settle();

    expect(forms()[0]?.dataset["page"]).toBe("register");
    expect(mounts).toHaveLength(1);
  });

  it("mounts again, once, for another client", async () => {
    const { rerender } = render(
      <SignInForm client={api.client()} id="sign-in" />,
    );

    await settle();
    rerender(<SignInForm client={api.client()} id="sign-in" />);
    await settle();

    expect(mounts).toHaveLength(2);
    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(forms()).toHaveLength(1);
  });

  it("mounts again, once, for another base URL, appearance or return URL", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const { rerender } = render(
      <SignInForm publishableKey={KEY} baseUrl={BASE} id="sign-in" />,
    );

    await settle();
    rerender(
      <SignInForm publishableKey={KEY} baseUrl={`${BASE}/`} id="sign-in" />,
    );
    await settle();

    expect(mounts).toHaveLength(2);

    rerender(
      <SignInForm
        publishableKey={KEY}
        baseUrl={`${BASE}/`}
        id="sign-in"
        appearance={{ "--hp-button-radius": "0" }}
      />,
    );
    await settle();

    expect(mounts).toHaveLength(3);
    expect(forms()[0]?.style.getPropertyValue("--hp-button-radius")).toBe("0");

    rerender(
      <SignInForm
        publishableKey={KEY}
        baseUrl={`${BASE}/`}
        id="sign-in"
        appearance={{ "--hp-button-radius": "0" }}
        returnUrl="https://app.acme.test/signed-in"
      />,
    );
    await settle();

    expect(mounts).toHaveLength(4);
    expect(mounts[3]?.options.returnUrl).toBe(
      "https://app.acme.test/signed-in",
    );
    expect(forms()).toHaveLength(1);
  });

  it("signs straight into the organization it is given, and mounts again, once, for another", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const { rerender } = render(
      <SignInForm
        publishableKey={KEY}
        baseUrl={BASE}
        id="sign-in"
        organization="org-1"
      />,
    );

    await settle();

    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.options.organization).toBe("org-1");

    rerender(
      <SignInForm
        publishableKey={KEY}
        baseUrl={BASE}
        id="sign-in"
        organization="org-1"
      />,
    );
    await settle();

    expect(mounts).toHaveLength(1);

    rerender(
      <SignInForm
        publishableKey={KEY}
        baseUrl={BASE}
        id="sign-in"
        organization="org-2"
      />,
    );
    await settle();

    expect(mounts).toHaveLength(2);
    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(mounts[1]?.options.organization).toBe("org-2");
    expect(forms()).toHaveLength(1);
  });

  it("calls the callback it was last given", async () => {
    const client = api.client();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <SignInForm client={client} id="sign-in" onScreenChange={first} />,
    );

    await settle();
    first.mockClear();
    rerender(
      <SignInForm
        client={client}
        id="sign-in"
        onScreenChange={second}
        initialScreen="sign-up"
      />,
    );
    await settle();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith("register");
  });

  it("shows the fallback until the first screen is drawn", async () => {
    render(
      <SignInForm
        client={api.client()}
        id="sign-in"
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
      <SignInForm client={api.client()} id="sign-in" />,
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
        <SignInForm client={api.client()} id="sign-in" />
      </StrictMode>,
    );

    await settle();

    expect(forms()).toHaveLength(1);
    expect(document.head.querySelectorAll("style")).toHaveLength(1);

    unmount();

    expect(document.head.querySelectorAll("style")).toHaveLength(0);
    expect(mounts.length).toBeGreaterThan(0);

    for (const each of mounts) {
      expect(each.unmount).toHaveBeenCalledTimes(1);
    }
  });
});

/** Type into a field of the form, as a person does. */
function fill(name: string, value: string): HTMLInputElement {
  const input = element().querySelector<HTMLInputElement>(
    `input[name="${name}"]`,
  );

  if (!input) {
    throw new Error(`No field named ${name} is drawn.`);
  }

  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));

  return input;
}

describe("SignInForm and the Environment's sign-up fields", () => {
  it("asks the Environment's own fields at sign-up, and sends the answers", async () => {
    api.ownFields = [COMPANY];
    render(
      <SignInForm
        client={api.serverClient()}
        id="sign-in"
        initialScreen="sign-up"
      />,
    );
    await settle();

    expect(forms()[0]?.dataset["page"]).toBe("register");

    fill("email", "ada@acme.test");
    fill("password", "correct horse");
    fill("profile[company]", "Acme").form?.requestSubmit();
    await settle();

    expect(api.sent.at(-1)).toMatchObject({
      route: "register",
      body: {
        email: "ada@acme.test",
        profile: { company: "Acme" },
      },
    });
  });

  it("asks what a held sign-in owes on the finish screen, then calls onSignedIn once", async () => {
    const onSignedIn = vi.fn();
    const onScreenChange = vi.fn();

    api.owed = [COMPANY];
    render(
      <SignInForm
        client={api.serverClient()}
        id="sign-in"
        onSignedIn={onSignedIn}
        onScreenChange={onScreenChange}
      />,
    );
    await settle();

    fill("email", "ada@acme.test");
    fill("password", "correct horse").form?.requestSubmit();
    await settle();

    expect(forms()[0]?.dataset["page"]).toBe("finish-profile");
    expect(onScreenChange).toHaveBeenLastCalledWith("finish-profile");
    expect(onSignedIn).not.toHaveBeenCalled();

    fill("profile[company]", "Acme").form?.requestSubmit();
    await settle();

    expect(api.sent.at(-1)).toEqual({
      route: "login/profile",
      method: "POST",
      body: { completion_token: "completion-1", profile: { company: "Acme" } },
      ifMatch: null,
    });
    expect(onSignedIn).toHaveBeenCalledTimes(1);
    expect(onSignedIn).toHaveBeenCalledWith(
      expect.objectContaining({ status: "signed-in" }),
    );
  });
});
