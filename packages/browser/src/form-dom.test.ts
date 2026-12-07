// @vitest-environment jsdom
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  brandMark,
  checkbox,
  customContent,
  DownloadFile,
  footerLinks,
  labelParts,
  saveBar,
  field,
} from "./form-dom.js";

afterEach(() => {
  vi.restoreAllMocks();
});

/** What the page would show for `html` set as markup: the reference a clean input must match. */
function asDrawn(html: string): string {
  const template = document.createElement("template");

  template.innerHTML = html;

  return template.innerHTML;
}

function notice(html: string): HTMLElement | null {
  return customContent("notice", html);
}

describe("the customer's own content", () => {
  it("draws a legitimate notice, as the API serves it, unchanged", () => {
    // `renderHostedContent`'s output: every kept element, and a link with
    // the attributes the API adds as it draws.
    const served =
      "<p>Planned maintenance on <strong>Sunday</strong>, <em>02:00 UTC</em>.<br />" +
      'See <a href="https://status.acme.test/" target="_blank" rel="noopener noreferrer">the status page</a>.</p>' +
      "<ul><li>Sign-in</li><li>Account</li></ul><ol><li>One</li></ol>" +
      '<img src="https://cdn.acme.test/banner.png" alt="Acme" />' +
      '<img src="https://cdn.acme.test/plain.png" />';
    const element = notice(served);

    expect(element?.className).toBe("hp-custom hp-custom-notice");
    expect(element?.innerHTML).toBe(asDrawn(served));
  });

  it.each([
    ["an image whose handler would run", '<img src=x onerror="alert(1)">', ""],
    [
      "a handler on an image it keeps",
      '<img src="https://cdn.acme.test/a.png" onerror="alert(1)" onload="alert(2)">',
      '<img src="https://cdn.acme.test/a.png">',
    ],
    ["a javascript: link", '<a href="javascript:alert(1)">Click</a>', "Click"],
    ["a mixed-case scheme", '<a href="JaVaScRiPt:alert(1)">Click</a>', "Click"],
    [
      "an entity-encoded scheme",
      '<a href="&#106;avascript&#58;alert(1)">Click</a>',
      "Click",
    ],
    [
      "a scheme split by an encoded tab",
      '<a href="java&#x09;script:alert(1)">Click</a>',
      "Click",
    ],
    [
      "an address with a space before it",
      '<a href=" https://acme.test">Click</a>',
      "Click",
    ],
    ["a scheme-relative address", '<a href="//evil.test/x">Click</a>', "Click"],
    [
      "a data: link",
      '<a href="data:text/html,<script>alert(1)</script>">Click</a>',
      "Click",
    ],
    [
      "an SVG with a handler",
      '<svg onload="alert(1)"><circle r="2"/></svg>',
      "",
    ],
    [
      "a frame",
      '<iframe src="https://evil.test" srcdoc="<script>alert(1)</script>">words</iframe>',
      "",
    ],
    ["a style", "<style>body { display: none }</style>", ""],
    ["a script", "<script>alert(1)</script>", ""],
    [
      "a data: image",
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="x">',
      "",
    ],
    ["an http image", '<img src="http://cdn.acme.test/a.png">', ""],
    [
      "a style, a class and a handler on a kept element",
      '<p style="position:fixed" class="hp-card" onclick="alert(1)" id="x">Hi</p>',
      "<p>Hi</p>",
    ],
    [
      "a link's own target, rel and handler",
      '<a href="https://acme.test" target="_self" rel="opener" onclick="alert(1)">Go</a>',
      '<a href="https://acme.test" target="_blank" rel="noopener noreferrer">Go</a>',
    ],
    [
      "an element outside the list, whose content stays",
      '<div><h1>Big</h1><form action="https://evil.test"><input name="password"><button>Send</button></form></div>',
      "BigSend",
    ],
    ["a comment", "<p>A<!-- hidden --></p>", "<p>A</p>"],
    [
      "a textarea's, an option's and a noscript's content",
      "<textarea>t</textarea><select><option>o</option></select><noscript><img src=x onerror=alert(1)></noscript>",
      "",
    ],
  ])("takes out %s", (_name, html, kept) => {
    const element = notice(`${html}<p>after</p>`);

    expect(element?.innerHTML).toBe(`${kept}<p>after</p>`);
  });

  it("keeps an https link whose scheme is written in capitals, as the API does", () => {
    expect(notice('<a href="HTTPS://acme.test/x">Go</a>')?.innerHTML).toBe(
      '<a href="HTTPS://acme.test/x" target="_blank" rel="noopener noreferrer">Go</a>',
    );
  });

  it("draws nothing when nothing is left, as the API serves nothing", () => {
    expect(
      notice("<script>alert(1)</script> <img src=x onerror=alert(1)>"),
    ).toBeNull();
    expect(customContent("footer", "")).toBeNull();
    expect(customContent("footer", null)).toBeNull();
  });

  it("never sets the content as markup on an element in the page", () => {
    const setter = vi.spyOn(Element.prototype, "innerHTML", "set");

    customContent("footer", '<img src=x onerror="alert(1)"><p>Hi</p>');

    expect(setter).not.toHaveBeenCalled();
  });
});

describe("the footer's links", () => {
  const get = (key: string) => key;

  function links(branding: Record<string, unknown>): string[][] {
    return Array.from(
      footerLinks(branding, get)?.querySelectorAll("a") ?? [],
    ).map((each) => [
      each.textContent ?? "",
      each.getAttribute("href") ?? "",
      each.getAttribute("rel") ?? "",
    ]);
  }

  it("draws the addresses the API takes, opening with no referrer", () => {
    expect(
      links({
        support_url: "mailto:help@acme.test",
        terms_url: "https://acme.test/terms",
        privacy_url: "HTTPS://acme.test/privacy",
      }),
    ).toEqual([
      [
        "authHosted.shell.needHelp",
        "mailto:help@acme.test",
        "noopener noreferrer",
      ],
      [
        "authHosted.shell.terms",
        "https://acme.test/terms",
        "noopener noreferrer",
      ],
      [
        "authHosted.shell.privacy",
        "HTTPS://acme.test/privacy",
        "noopener noreferrer",
      ],
    ]);
    expect(links({ support_url: "https://acme.test/help" })).toHaveLength(1);
  });

  it.each([
    ["javascript:alert(1)"],
    ["JavaScript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["http://acme.test/terms"],
    ["//acme.test/terms"],
    ["/terms"],
    [" https://acme.test/terms"],
    ["https://acme.test/te rms"],
    ["vbscript:msgbox(1)"],
  ])("draws no link to %s", (address) => {
    expect(
      links({
        support_url: address,
        terms_url: address,
        privacy_url: address,
      }),
    ).toEqual([]);
  });

  it("draws no mailto: link for terms or privacy, which the API takes only for support", () => {
    expect(
      links({
        terms_url: "mailto:legal@acme.test",
        privacy_url: "mailto:legal@acme.test",
      }),
    ).toEqual([]);
  });
});

describe("the logo", () => {
  const STORED =
    "https://auth.acme.test/branding-images/3f9a1c0e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f-480x120.png";
  const STORED_DARK = STORED.replace("480x120", "400x100");

  function drawn(branding: Record<string, unknown>) {
    const mark = brandMark({ product_name: "Acme", ...branding });

    return {
      img: mark?.querySelector("img")?.getAttribute("src") ?? null,
      source: mark?.querySelector("source")?.getAttribute("srcset") ?? null,
      wordmark: mark?.querySelector(".hp-wordmark")?.textContent ?? null,
    };
  }

  it("draws a logo and its dark version the API stores", () => {
    expect(
      drawn({
        logo_url: STORED,
        logo_dark_url: STORED_DARK,
        color_scheme: "system",
      }),
    ).toEqual({ img: STORED, source: STORED_DARK, wordmark: null });
  });

  it("draws a logo a local API serves over http on this machine", () => {
    const local = "http://localhost:8080/branding-images/a-1x1.png";

    expect(drawn({ logo_url: local }).img).toBe(local);
  });

  it.each([
    ["javascript:alert(1)"],
    ["data:image/svg+xml,<svg onload=alert(1)>"],
    ["http://cdn.evil.test/logo.png"],
    ["/branding-images/a.png"],
    ["//cdn.evil.test/logo.png"],
    [`${STORED} 2x, https://evil.test/x.png`],
  ])("draws no logo from %s, and the name in its place", (address) => {
    expect(drawn({ logo_url: address })).toEqual({
      img: null,
      source: null,
      wordmark: "Acme",
    });
  });

  it.each([
    ["javascript:alert(1)"],
    [`${STORED} 1x, https://evil.test/x.png 2x`],
    ["http://cdn.evil.test/dark.png"],
  ])("draws no dark version from %s", (address) => {
    expect(
      drawn({
        logo_url: STORED,
        logo_dark_url: address,
        color_scheme: "system",
      }),
    ).toEqual({ img: STORED, source: null, wordmark: null });
    expect(
      drawn({ logo_url: STORED, logo_dark_url: address, color_scheme: "dark" })
        .img,
    ).toBe(STORED);
  });
});

/**
 * Stand-ins for the browser's file addresses, which jsdom lacks, and a stop
 * to jsdom's navigation, which it does not implement: what a press would
 * download is what the link points at when the press ends.
 */
function stubFiles() {
  const files: Blob[] = [];
  const revoked: string[] = [];
  const original = {
    createObjectURL: Object.getOwnPropertyDescriptor(URL, "createObjectURL"),
    revokeObjectURL: Object.getOwnPropertyDescriptor(URL, "revokeObjectURL"),
  };
  const downloads: { href: string; download: string }[] = [];
  const follow = (event: MouseEvent) => {
    const link = (event.target as Element).closest("a[download]");

    if (link instanceof HTMLAnchorElement) {
      downloads.push({ href: link.href, download: link.download });
      event.preventDefault();
    }
  };

  URL.createObjectURL = (file: Blob) => {
    files.push(file);

    return `blob:https://app.acme.test/${files.length}`;
  };
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
  window.addEventListener("click", follow);
  onTestFinished(() => {
    window.removeEventListener("click", follow);

    for (const [name, descriptor] of Object.entries(original)) {
      if (descriptor) {
        Object.defineProperty(URL, name, descriptor);
      } else {
        Reflect.deleteProperty(URL, name);
      }
    }
  });

  return { files, revoked, downloads };
}

describe("the recovery codes' download", () => {
  const CODES = ["aaaa-bbbb", "cccc-dddd"];

  function attributes(element: Element): string[] {
    return [element, ...Array.from(element.querySelectorAll("*"))].flatMap(
      (each) => Array.from(each.attributes).map((attribute) => attribute.value),
    );
  }

  it("holds no code in any attribute before the press, and is the hosted page's link", () => {
    const stub = stubFiles();
    const element = new DownloadFile().link(
      CODES,
      "recovery-codes.txt",
      "Download",
    );

    expect(element.tagName).toBe("A");
    expect(element.getAttribute("class")).toBe(
      "hp-button hp-button--secondary",
    );
    expect(element.getAttribute("download")).toBe("recovery-codes.txt");
    // An href makes the link take focus and answer Enter.
    expect(element.getAttribute("href")).toBe("#");
    expect(attributes(element).some((value) => value.includes("aaaa"))).toBe(
      false,
    );
    expect(stub.files).toHaveLength(0);
  });

  it("saves the codes under the hosted file name on a press, making one file for two presses", async () => {
    const stub = stubFiles();
    const file = new DownloadFile();
    const element = file.link(CODES, "recovery-codes.txt", "Download");

    document.body.appendChild(element);
    element.click();
    element.click();

    expect(stub.files).toHaveLength(1);
    expect(await stub.files[0]?.text()).toBe("aaaa-bbbb\ncccc-dddd\n");
    expect(stub.files[0]?.type).toBe("text/plain;charset=utf-8");
    expect(stub.downloads).toEqual([
      { href: "blob:https://app.acme.test/1", download: "recovery-codes.txt" },
      { href: "blob:https://app.acme.test/1", download: "recovery-codes.txt" },
    ]);
    expect(stub.revoked).toEqual([]);
    expect(document.body.innerHTML).not.toContain("aaaa");

    // The same screen drawn again keeps the file.
    const again = file.link(CODES, "recovery-codes.txt", "Download");

    document.body.appendChild(again);
    again.click();

    expect(stub.files).toHaveLength(1);
    element.remove();
    again.remove();
  });

  it("revokes the file once on release, and makes none for a release before any press", () => {
    const stub = stubFiles();
    const file = new DownloadFile();

    file.release();

    expect(stub.revoked).toEqual([]);

    const element = file.link(CODES, "recovery-codes.txt", "Download");

    document.body.appendChild(element);
    element.click();
    file.release();
    file.release();

    expect(stub.revoked).toEqual(["blob:https://app.acme.test/1"]);
    element.remove();
  });

  it("makes another file for other codes, revoking the one before", () => {
    const stub = stubFiles();
    const file = new DownloadFile();
    const first = file.link(CODES, "recovery-codes.txt", "Download");

    document.body.appendChild(first);
    first.click();

    const second = file.link(["eeee-ffff"], "recovery-codes.txt", "Download");

    document.body.appendChild(second);
    second.click();

    expect(stub.files).toHaveLength(2);
    expect(stub.revoked).toEqual(["blob:https://app.acme.test/1"]);
    first.remove();
    second.remove();
  });
});

describe("a checkbox's label", () => {
  it("reads `[words](address)` as a link only for an https address", () => {
    expect(
      labelParts(
        "I accept the [terms](https://acme.test/terms), not [this](http://acme.test) or [that](javascript:alert(1))",
      ),
    ).toEqual([
      { text: "I accept the ", href: null },
      { text: "terms", href: "https://acme.test/terms" },
      {
        text: ", not [this](http://acme.test) or [that](javascript:alert(1))",
        href: null,
      },
    ]);
  });

  it("draws the words as text, never as markup", () => {
    const { element } = checkbox(
      "<img src=x onerror=alert(1)> [terms](https://acme.test/t)",
      {
        id: "terms",
        name: "profile[terms]",
        checked: false,
        links: true,
      },
    );

    expect(element.querySelector("img")).toBeNull();
    expect(element.querySelector("label")?.textContent).toContain("<img");
    expect(element.querySelector("a")?.getAttribute("target")).toBe("_blank");
  });
});

describe("the save bar", () => {
  function drawn() {
    const form = document.createElement("form");
    const name = field({
      id: "first_name",
      name: "first_name",
      label: "First name",
      value: "Ada",
      extra: { "data-hp-saved": "Ada" },
    });

    form.append(name.element);

    const onDiscard = vi.fn();
    const bar = saveBar(form, {
      state: "clean",
      note: "Saved when you select Save.",
      clean: "Everything is saved.",
      unsaved: (count) => `${count} unsaved`,
      save: "Save",
      discard: "Discard",
      onDiscard,
    });

    form.append(bar.element);

    return { form, input: name.input, bar, onDiscard };
  }

  it("counts the controls changed from what is saved, and shows its actions only then", () => {
    const { input, bar } = drawn();
    const note = () =>
      bar.element.querySelector(".hp-save-bar__note")?.textContent;

    expect(note()).toBe("Saved when you select Save.");
    expect(bar.save.hidden).toBe(true);

    input.value = "Augusta";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(note()).toBe("1 unsaved");
    expect(bar.element.className).toBe("hp-save-bar hp-save-bar--unsaved");
    expect(bar.save.hidden).toBe(false);

    input.value = "Ada";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(note()).toBe("Everything is saved.");
    expect(bar.save.hidden).toBe(true);
  });

  it("hands Discard to the page", () => {
    const { bar, onDiscard } = drawn();

    bar.element.querySelector<HTMLButtonElement>("[data-hp-discard]")?.click();

    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
