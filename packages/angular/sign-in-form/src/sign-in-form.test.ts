import {
  Component,
  provideZonelessChangeDetection,
  signal,
} from "@angular/core";
import { TestBed, type ComponentFixture } from "@angular/core/testing";
import type * as Browser from "@canopy-io/browser";
import type * as Form from "@canopy-io/browser/sign-in-form";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

import { CanopySignInFormComponent } from "./sign-in-form";
import { BASE, FakeDirectApi, KEY } from "../../src/testing/fake-direct-api";

/** Every form mounted, and its handle's `unmount` as a spy. */
const mounts = vi.hoisted(
  () => [] as { options: Form.MountSignInOptions; unmount: Mock<() => void> }[],
);

vi.mock("@canopy-io/browser/sign-in-form", async (importOriginal) => {
  const actual = await importOriginal<typeof Form>();

  return {
    ...actual,
    mountSignIn: (
      element: HTMLElement,
      options: Form.MountSignInOptions,
    ): Form.SignInFormHandle => {
      const handle = actual.mountSignIn(element, options);
      const unmount = vi.fn(handle.unmount.bind(handle));

      handle.unmount = unmount;
      mounts.push({ options, unmount });

      return handle;
    },
  };
});

@Component({
  imports: [CanopySignInFormComponent],
  template: `
    <canopy-sign-in-form
      id="sign-in"
      [client]="client()"
      [publishableKey]="publishableKey()"
      [baseUrl]="baseUrl()"
      [language]="language()"
      [initialScreen]="initialScreen()"
      [appearance]="appearance()"
      [returnUrl]="returnUrl()"
      [organization]="organization()"
      (screenChange)="shown.set($event)"
    />
    <p id="shown">{{ shown() }}</p>
  `,
})
class Host {
  readonly client = signal<Browser.CanopyDirectClient | undefined>(undefined);
  readonly publishableKey = signal<string | undefined>(undefined);
  readonly baseUrl = signal<string | undefined>(undefined);
  readonly language = signal<string | undefined>(undefined);
  readonly initialScreen = signal<"sign-in" | "sign-up" | undefined>(undefined);
  readonly appearance =
    signal<Form.MountSignInOptions["appearance"]>(undefined);
  readonly returnUrl = signal<string | undefined>(undefined);
  readonly organization = signal<string | undefined>(undefined);
  readonly shown = signal<Form.SignInScreen | null>(null);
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
    "#sign-in",
  ) as HTMLElement;
}

/** The form's roots inside the element. */
function forms(): HTMLElement[] {
  return Array.from(element().querySelectorAll<HTMLElement>(".hp-root"));
}

/** The Environment's stylesheet the form added, beside Angular's own styles. */
function stylesheets(): HTMLStyleElement[] {
  return Array.from(document.head.querySelectorAll("style")).filter(
    (style) => style.textContent === ".hp-root{}",
  );
}

describe("CanopySignInFormComponent", () => {
  it("mounts once and draws the form inside its element", async () => {
    host().client.set(api.client());
    await settle();

    expect(mounts).toHaveLength(1);
    expect(forms()).toHaveLength(1);
    expect(forms()[0]?.dataset["page"]).toBe("login");
  });

  it("sends no request and does not mount again when change detection runs with the same inputs", async () => {
    const page = host();

    page.client.set(api.client());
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

  it("does the same when it creates its own client from a key", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const page = host();

    page.publishableKey.set(KEY);
    page.baseUrl.set(BASE);
    await settle();

    const requests = api.requests.length;

    await settle();
    await settle();

    expect(requests).toBeGreaterThan(0);
    expect(api.requests).toHaveLength(requests);
    expect(mounts).toHaveLength(1);
    expect(forms()).toHaveLength(1);
  });

  it("shows another language and screen where it stands, without mounting again", async () => {
    const page = host();

    page.client.set(api.client());
    await settle();

    const form = forms()[0];

    page.language.set("ar");
    await settle();

    expect(api.requests.at(-1)).toBe("config/text?language=ar");
    expect(form?.dir).toBe("rtl");

    page.initialScreen.set("sign-up");
    await settle();

    expect(form?.dataset["page"]).toBe("register");
    expect(mounts).toHaveLength(1);
    expect(forms()).toEqual([form]);
  });

  it("reports the screen through screenChange, in a zoneless app", async () => {
    const page = host();

    page.client.set(api.client());
    await settle();

    const shown = () =>
      (fixture.nativeElement as HTMLElement).querySelector("#shown")
        ?.textContent;

    expect(shown()).toBe("login");

    page.initialScreen.set("sign-up");
    await settle();

    expect(shown()).toBe("register");
  });

  it("mounts again, once, for another client", async () => {
    const page = host();

    page.client.set(api.client());
    await settle();
    page.client.set(api.client());
    await settle();

    expect(mounts).toHaveLength(2);
    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(forms()).toHaveLength(1);
  });

  it("mounts again, once, for another base URL, appearance or return URL", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const page = host();

    page.publishableKey.set(KEY);
    page.baseUrl.set(BASE);
    await settle();
    page.baseUrl.set(`${BASE}/`);
    await settle();

    expect(mounts).toHaveLength(2);

    page.appearance.set({ "--hp-button-radius": "0" });
    await settle();

    expect(mounts).toHaveLength(3);
    expect(forms()[0]?.style.getPropertyValue("--hp-button-radius")).toBe("0");

    page.returnUrl.set("https://app.acme.test/signed-in");
    await settle();

    expect(mounts).toHaveLength(4);
    expect(mounts[3]?.options.returnUrl).toBe(
      "https://app.acme.test/signed-in",
    );
    expect(forms()).toHaveLength(1);
  });

  it("signs straight into the organization it is given, and mounts again, once, for another", async () => {
    vi.stubGlobal("fetch", vi.fn(api.fetch));

    const page = host();

    page.publishableKey.set(KEY);
    page.baseUrl.set(BASE);
    page.organization.set("org-1");
    await settle();

    expect(mounts).toHaveLength(1);
    expect(mounts[0]?.options.organization).toBe("org-1");

    page.language.set("en");
    await settle();

    expect(mounts).toHaveLength(1);

    page.organization.set("org-2");
    await settle();

    expect(mounts).toHaveLength(2);
    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(mounts[1]?.options.organization).toBe("org-2");
    expect(forms()).toHaveLength(1);
  });

  it("takes the form and its stylesheet out when it is destroyed", async () => {
    host().client.set(api.client());
    await settle();

    const hostElement = element();

    expect(stylesheets()).toHaveLength(1);

    fixture.destroy();

    expect(mounts[0]?.unmount).toHaveBeenCalledTimes(1);
    expect(hostElement.querySelector(".hp-root")).toBeNull();
    expect(stylesheets()).toHaveLength(0);
  });
});
