import {
  Component,
  provideZonelessChangeDetection,
  signal,
} from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import type * as Browser from "@canopy-io/browser";
import type * as Form from "@canopy-io/browser/account-form";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { CanopyAccountFormComponent } from "./account-form";
import { SESSION_ENDED_EVENT } from "./index";
import { COMPANY, FakeDirectApi, KEY } from "../../src/testing/fake-direct-api";

/** Every form mounted, its handle, and the handle's `unmount` as a spy. */
const mounts = vi.hoisted(
  () =>
    [] as {
      options: Form.MountAccountOptions;
      handle: Form.AccountFormHandle;
      unmount: Mock<() => void>;
    }[],
);

vi.mock("@canopy-io/browser/account-form", async (importOriginal) => {
  const actual = await importOriginal<typeof Form>();

  return {
    ...actual,
    mountAccount: (
      element: HTMLElement,
      options: Form.MountAccountOptions,
    ): Form.AccountFormHandle => {
      const handle = actual.mountAccount(element, options);
      const unmount = vi.fn(handle.unmount.bind(handle));

      handle.unmount = unmount;
      mounts.push({ options, handle, unmount });

      return handle;
    },
  };
});

@Component({
  imports: [CanopyAccountFormComponent],
  template: `
    <canopy-account-form
      id="account"
      [client]="client()"
      [publishableKey]="publishableKey()"
      [baseUrl]="baseUrl()"
      [language]="language()"
      [initialScreen]="initialScreen()"
      [appearance]="appearance()"
      [returnUrl]="returnUrl()"
      (screenChange)="shown.set($event)"
      (sessionEnded)="ended.set($event)"
    />
    <p id="shown">{{ shown() }}</p>
    <p id="ended">{{ ended()?.reason }}</p>
  `,
})
class Host {
  readonly client = signal<Browser.CanopyDirectClient | undefined>(undefined);
  readonly publishableKey = signal<string | undefined>(undefined);
  readonly baseUrl = signal<string | undefined>(undefined);
  readonly language = signal<string | undefined>(undefined);
  readonly initialScreen = signal<"security" | "profile" | undefined>(
    undefined,
  );
  readonly appearance =
    signal<Form.MountAccountOptions["appearance"]>(undefined);
  readonly returnUrl = signal<string | undefined>(undefined);
  readonly shown = signal<Form.AccountScreen | null>(null);
  readonly ended = signal<Form.AccountSessionEnded | null>(null);
}

let api: FakeDirectApi;
let fixture: ComponentFixture<Host>;

beforeEach(() => {
  history.replaceState(null, "", "/");
  api = new FakeDirectApi();
  mounts.length = 0;
});

afterEach(() => {
  TestBed.resetTestingModule();
  vi.unstubAllGlobals();
});

function host(): Host {
  TestBed.configureTestingModule({
    providers: [provideZonelessChangeDetection()],
  });
  fixture = TestBed.createComponent(Host);

  return fixture.componentInstance;
}

/** Run change detection and let the form's answers arrive. */
async function settle(): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();

  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  fixture.detectChanges();
  await fixture.whenStable();
}

function element(): HTMLElement {
  return (fixture.nativeElement as HTMLElement).querySelector(
    "#account",
  ) as HTMLElement;
}

/** The form's roots inside the element. */
function forms(): HTMLElement[] {
  return Array.from(element().querySelectorAll<HTMLElement>(".hp-root"));
}

/** The screen the form mounted last shows now. */
function screen(): Form.AccountScreen | null | undefined {
  return mounts.at(-1)?.handle.screen;
}

function text(id: string): string | null | undefined {
  return (fixture.nativeElement as HTMLElement).querySelector(`#${id}`)
    ?.textContent;
}

/** The Environment's stylesheet the form added, beside Angular's own styles. */
function stylesheets(): HTMLStyleElement[] {
  return Array.from(document.head.querySelectorAll("style")).filter(
    (style) => style.textContent === ".hp-root{}",
  );
}

describe("CanopyAccountFormComponent", () => {
  it("mounts once and draws the security settings inside its element", async () => {
    host().client.set(api.accountClient());
    await settle();

    expect(mounts).toHaveLength(1);
    expect(forms()).toHaveLength(1);
    expect(screen()).toBe("security");
    expect(text("shown")).toBe("security");
  });

  it("passes every input the form takes", async () => {
    const page = host();
    const client = api.accountClient();

    page.client.set(client);
    page.language.set("ar");
    page.initialScreen.set("profile");
    page.appearance.set({ "--hp-button-radius": "999px" });
    page.returnUrl.set("https://app.acme.test/account");
    await settle();

    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.options).toMatchObject({
      client,
      language: "ar",
      initialScreen: "profile",
      appearance: { "--hp-button-radius": "999px" },
      returnUrl: "https://app.acme.test/account",
    });
    expect(screen()).toBe("profile");
    expect(forms()[0]?.dir).toBe("rtl");
    expect(text("shown")).toBe("profile");
  });

  it("sends no request and does not mount again when change detection runs with the same inputs", async () => {
    const page = host();

    page.client.set(api.accountClient());
    page.language.set("en");
    page.appearance.set({ "--hp-button-radius": "999px" });
    await settle();

    const requests = api.requests.length;
    const form = forms()[0];

    for (let i = 0; i < 3; i += 1) {
      // A new appearance object with the same tokens.
      page.appearance.set({ "--hp-button-radius": "999px" });
      await settle();
    }

    expect(requests).toBeGreaterThan(0);
    expect(api.requests).toHaveLength(requests);
    expect(mounts).toHaveLength(1);
    expect(forms()).toEqual([form]);
  });

  it("shows another language and screen where it stands, without mounting again", async () => {
    const page = host();

    page.client.set(api.accountClient());
    await settle();

    const form = forms()[0];

    page.language.set("ar");
    await settle();

    expect(api.requests.at(-1)).toBe("config/text?language=ar");
    expect(form?.dir).toBe("rtl");

    page.initialScreen.set("profile");
    await settle();

    expect(screen()).toBe("profile");
    expect(mounts).toHaveLength(1);
    expect(forms()).toEqual([form]);
  });

  it("mounts again, once, for another client, appearance or return URL", async () => {
    const page = host();

    page.client.set(api.accountClient());
    await settle();
    page.client.set(api.accountClient());
    await settle();

    expect(mounts).toHaveLength(2);
    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);

    page.appearance.set({ "--hp-button-radius": "0" });
    await settle();

    expect(mounts).toHaveLength(3);
    expect(forms()[0]?.style.getPropertyValue("--hp-button-radius")).toBe("0");

    page.returnUrl.set("https://app.acme.test/account");
    await settle();

    expect(mounts).toHaveLength(4);
    expect(mounts[3]?.options.returnUrl).toBe("https://app.acme.test/account");
    expect(forms()).toHaveLength(1);
  });

  it("creates its own client from a key, mounts again for another base URL, and reports a session that is not there", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const page = host();
    const events: unknown[] = [];

    page.publishableKey.set(KEY);
    page.baseUrl.set(location.origin);
    fixture.detectChanges();
    element().addEventListener(SESSION_ENDED_EVENT, (event) => {
      events.push((event as CustomEvent).detail);
    });
    await settle();

    expect(api.requests.filter((route) => route === "refresh")).toHaveLength(1);
    expect(screen()).toBe("session-ended");
    expect(text("ended")).toBe("ended");
    // Settled signed out, it reads none of the account.
    expect(
      api.requests.filter((route) =>
        ["me", "me/security", "sessions", "social-links"].includes(route),
      ),
    ).toEqual([]);
    expect(events).toEqual([{ reason: "ended" }]);

    const requests = api.requests.length;

    await settle();

    expect(api.requests).toHaveLength(requests);
    expect(mounts).toHaveLength(1);

    page.baseUrl.set(`${location.origin}/`);
    await settle();

    expect(mounts).toHaveLength(2);
    expect(forms()).toHaveLength(1);
  });

  it("emits sessionEnded when the session ends while it is open", async () => {
    const page = host();
    const client = api.accountClient();

    page.client.set(client);
    await settle();

    expect(text("ended")).toBe("");

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))),
    );
    await client.signOut().catch(() => undefined);
    await settle();

    expect(text("ended")).toBe("ended");
    expect(mounts).toHaveLength(1);
  });

  it("takes the form and its stylesheet out when it is destroyed", async () => {
    host().client.set(api.accountClient());
    await settle();

    const hostElement = element();

    expect(stylesheets()).toHaveLength(1);

    fixture.destroy();

    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(hostElement.querySelector(".hp-root")).toBeNull();
    expect(stylesheets()).toHaveLength(0);
  });
});

describe("CanopyAccountFormComponent and the Environment's sign-up fields", () => {
  it("saves an answer from the Profile tab at the version it read, and says it saved", async () => {
    const page = host();

    api.ownFields = [COMPANY];
    api.answers = { company: "Initech" };
    page.client.set(api.accountClient());
    page.initialScreen.set("profile");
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
  });
});
