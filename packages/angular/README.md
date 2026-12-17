# @canopy-io/angular

Sign people in to an Angular single-page app with [Canopy](https://canopy-io.com), through Canopy's hosted login or through Canopy's sign-in form drawn inside your own page, and decide what each page shows from the person's permissions.

## Which package

- **An Angular single-page app with no backend:** this package. It is providers, signals, a route guard, an HTTP interceptor, directives and a component over [`@canopy-io/browser`](https://www.npmjs.com/package/@canopy-io/browser), which does the work: the sign-in, the tokens in memory, refresh, and the permission checks.
- **Any app with a backend:** [`@canopy-io/node`](https://www.npmjs.com/package/@canopy-io/node) on the server.

## Install

```bash
npm install @canopy-io/angular
```

Angular 20, 21 or 22, standalone APIs. `@canopy-io/browser` comes with it, and everything it exports is exported from here too.

## Hosted Login

The person signs in on Canopy's hosted pages and comes back to your app, which is a **public** OAuth client with no secret.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → OAuth Clients** and register a client with **Client Type** set to **Public**, your callback URL as a redirect URI, and the page `signOut()` lands on as a post-logout redirect URL.
2. Add your app's origin, such as `https://app.example.com`, to the Environment's **Allowed web origins** (**Tenant → Authentication → Allowed URLs**). Without it the browser cannot read Canopy's token responses.

**Example**

```ts
// app.config.ts
import { provideHttpClient, withInterceptors } from "@angular/common/http";
import type { ApplicationConfig } from "@angular/core";
import { provideRouter } from "@angular/router";
import { canopyAuthInterceptor, provideCanopy } from "@canopy-io/angular";

import { routes } from "./app.routes";

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideCanopy({
      issuer: "https://auth.canopy-io.com/environments/<environment_id>",
      clientId: "<public client_id>",
      redirectUri: `${location.origin}/callback`,
      postLogoutRedirectUri: `${location.origin}/`,
      // The token is attached to these origins and to no other.
      apiOrigins: ["https://api.example.com"],
    }),
    provideHttpClient(withInterceptors([canopyAuthInterceptor])),
  ],
};
```

```ts
// app.routes.ts
import type { Routes } from "@angular/router";
import { canopyAuthGuard } from "@canopy-io/angular";

export const routes: Routes = [
  {
    path: "reports",
    canActivate: [canopyAuthGuard],
    loadComponent: () => import("./reports"),
  },
];
```

```ts
import { Component, inject, input } from "@angular/core";
import {
  CanopyAuth,
  CanopyCanDirective,
  CanopySignedInDirective,
  CanopySignedOutDirective,
} from "@canopy-io/angular";

@Component({
  selector: "app-deal",
  imports: [
    CanopyCanDirective,
    CanopySignedInDirective,
    CanopySignedOutDirective,
  ],
  template: `
    <button *canopySignedOut (click)="auth.signIn()">Sign in</button>
    <p *canopySignedIn>{{ auth.user()?.email }}</p>

    <button *canopyCan="'deals.update'; nodeId: teamId(); else: readOnly">
      Edit
    </button>
    <ng-template #readOnly><span>Read only</span></ng-template>
  `,
})
export class DealComponent {
  readonly auth = inject(CanopyAuth);
  readonly teamId = input.required<string>();
}
```

## Embedded sign-in form

`<canopy-sign-in-form>` draws Canopy's sign-in and sign-up screens inside your page, through the Direct API: the hosted pages' screens, in the Environment's words, languages and styles, with no redirect.

**Setup**

1. In the Developer Console, open **Access Control → Integrations → Publishable Keys** and create a **Web** key. It is not a secret.
2. Reach the Direct API on your page's own site: a [custom auth domain](https://canopy-io.com/docs/authentication/custom-auth-domain) such as `https://auth.example.com`, or a same-site proxy. The session cookie refreshes only there.
3. Add your app's origin to the Environment's **Allowed web origins** (**Tenant → Authentication → Allowed URLs**).
4. If you offer social or SSO sign-in, add the page that holds the form to the Environment's **Redirect URLs**, on the same tab.

**Example**

```ts
import { Component } from "@angular/core";
import { Router } from "@angular/router";
import { createCanopyDirectClient } from "@canopy-io/angular";
import { CanopySignInFormComponent } from "@canopy-io/angular/sign-in-form";

const direct = createCanopyDirectClient({
  publishableKey: "<web publishable key>",
  baseUrl: "https://auth.example.com",
});

@Component({
  selector: "app-sign-in",
  imports: [CanopySignInFormComponent],
  template: `<canopy-sign-in-form [client]="direct" (signedIn)="done()" />`,
})
export class SignInPage {
  readonly direct = direct;

  constructor(private readonly router: Router) {}

  done(): void {
    void this.router.navigate(["/"]);
  }
}
```

`<canopy-account-form [client]="direct" (sessionEnded)="gone()" />`, from `@canopy-io/angular/account-form`, draws the hosted security pages the same way for the person signed in with the client. With no session, or once it ends, it says so, emits `sessionEnded` and dispatches `canopy-account:session-ended`, which bubbles out of its element; it does not navigate. An app that imports only one of the forms bundles only that one.

The form does not need `provideCanopy`. `CanopyAuth`, `CanopyPermissions`, the guard, the interceptor and the directives below read the Hosted Login client `provideCanopy` holds; an app that signs in only through the form calls `direct.start()` once per page load to restore the session before its own first read and to get the result of a social or SSO return (the form shares that run, and restores the session itself if the app has not), and reads it from that client (`subscribe`, `getSnapshot`, `getAccessToken`).

**Sign-up fields.** Both forms follow the Environment's sign-up fields with nothing to configure. `<canopy-sign-in-form>` asks them at sign-up and when a new person accepts an invitation, each refused answer's reason beside it. When a sign-in must finish the person's profile it shows a **Finish your profile** screen (`screenChange` emits `"finish-profile"`), after any recovery codes that came with it, and emits `signedIn` only once the answers are saved. `<canopy-account-form>`'s Profile tab shows the person's answers beside the name and saves them together from one save bar, at the version it read.

For a form of your own, the client, `SIGNUP_FIELDS_INVALID`, `signupFieldProblems` and the types (`SignupField`, `SignupAnswers`, `SignupFieldProblem` and the rest) come from this package too. A sign-in held for answers is the step `profile-completion-required`, which opens no session until `completeProfile` is answered:

```ts
import {
  signupFieldProblems,
  type CanopyDirectClient,
  type SignInStep,
  type SignupAnswers,
} from "@canopy-io/angular";

async function finishProfile(
  direct: CanopyDirectClient,
  step: SignInStep,
  answers: SignupAnswers,
): Promise<SignInStep> {
  if (step.status !== "profile-completion-required") {
    return step;
  }

  // Ask step.fields, only the ones owed, and send the answers by key.
  try {
    return await direct.completeProfile({
      completionToken: step.completionToken,
      profile: answers,
    });
  } catch (caught) {
    // Each refused answer, by its field's key: the sign-in stays held.
    for (const problem of signupFieldProblems(caught)) {
      console.warn(problem.key, problem.code);
    }

    throw caught;
  }
}
```

## API

**Providers**

- `provideCanopy(options)` takes the browser client's options, or `client` with one you created to share with code outside Angular. Before the first navigation it finishes a sign-in Canopy has just answered, or resumes the session silently, and puts the page the sign-in started on in the address bar, so the router lands there. That page is always a path on your app's origin: an address on another origin comes back as `/`, and an address the browser refuses leaves the page where it is without stopping the app starting. `resume: false` never sends a visitor to Canopy, for public apps. On the server it does nothing.
- `CANOPY_CLIENT` injects the browser client it holds, for anything the services do not cover.
- `canopyAuthGuard` admits a signed-in person and sends anyone else to Canopy's sign-in, coming back to the page they were opening.
- `canopyAuthInterceptor` attaches `Authorization: Bearer` to requests for the origins in `apiOrigins`, refreshing the token first when it is about to expire, and to no other origin. A request that already carries `Authorization` is left as it is.

**Signals** (`CanopyAuth`, injectable anywhere)

- `status()`, `isLoading()` and `isSignedIn()`.
- `user()`: the ID token's claims, or `null`, for display. `accessTokenClaims()`: the access token's.
- `organization()`: `{ orgId, orgRoles, orgScope }`. `organizationList()` returns a signal of `{ organizations, isLoading, error }`, for a switcher.
- `error()`: Canopy's last refusal, or a connection failure.
- `signIn()`, `signOut()`, `getAccessToken()` and `switchOrganization(id)`.

`CanopyPermissions.can(permission, { nodeId })` returns a signal of `{ allowed, isLoading, error }`; the same check returns the same signal.

**Directives**

- `*canopyCan="'deals.update'; nodeId: id; else: other"` renders its content when the person holds the permission, and the `else` template otherwise.
- `*canopySignedIn` (with an optional `else`) and `*canopySignedOut`. Neither renders while the session loads, so a sign-in button does not flash.

**Component**

**`<canopy-sign-in-form>`** (`CanopySignInFormComponent` from `@canopy-io/angular/sign-in-form`, standalone)

The inputs are [`mountSignIn`](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)'s options, and its callbacks are outputs.

| Input            | Type                                              | Required                                            | Default                                                                             | Description                                                                              |
| ---------------- | ------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `client`         | `CanopyDirectClient \| undefined`                 | Either `client`, or `publishableKey` with `baseUrl` | None                                                                                | The Direct API client the rest of the app reads the session from.                        |
| `publishableKey` | `string \| undefined`                             | With `baseUrl`, when there is no `client`           | None                                                                                | The Environment's `web` publishable key, to create a client from.                        |
| `baseUrl`        | `string \| undefined`                             | With `publishableKey`, when there is no `client`    | None                                                                                | Where the Direct API is.                                                                 |
| `language`       | `string \| undefined`                             | No                                                  | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it.                                    |
| `initialScreen`  | `"sign-in" \| "sign-up" \| undefined`             | No                                                  | `"sign-in"`                                                                         | Open on signing in or on signing up.                                                     |
| `appearance`     | ``Record<`--hp-${string}`, string> \| undefined`` | No                                                  | None: the Environment's own look                                                    | Published `--hp-*` tokens set on the form's root.                                        |
| `returnUrl`      | `string \| undefined`                             | No                                                  | This page, without its query                                                        | Where a social or SSO sign-in comes back to: one of the Environment's **Redirect URLs**. |
| `organization`   | `string \| undefined`                             | No                                                  | None                                                                                | An organization's id to sign straight into, on every way in that takes one.              |

| Output         | Type                         | Description                                                                                                                                 |
| -------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `signedIn`     | `EventEmitter<SignedInStep>` | Someone signed in. The form does not navigate; the app decides what follows.                                                                |
| `screenChange` | `EventEmitter<SignInScreen>` | The form moved to another screen ([the screen names](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)). |

**`<canopy-account-form>`** (`CanopyAccountFormComponent` from `@canopy-io/angular/account-form`, standalone)

The inputs are [`mountAccount`](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)'s options, and its callbacks are outputs.

| Input            | Type                                              | Required                                            | Default                                                                             | Description                                                                                    |
| ---------------- | ------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `client`         | `CanopyDirectClient \| undefined`                 | Either `client`, or `publishableKey` with `baseUrl` | None                                                                                | The Direct API client the person is signed in with.                                            |
| `publishableKey` | `string \| undefined`                             | With `baseUrl`, when there is no `client`           | None                                                                                | The Environment's `web` publishable key, to create a client from.                              |
| `baseUrl`        | `string \| undefined`                             | With `publishableKey`, when there is no `client`    | None                                                                                | Where the Direct API is.                                                                       |
| `language`       | `string \| undefined`                             | No                                                  | The browser's first language the Environment offers, else the Environment's default | The language to show, when the Environment offers it. Emails the form sends are written in it. |
| `initialScreen`  | `"security" \| "profile" \| undefined`            | No                                                  | `"security"`                                                                        | Open on the security settings or on the profile.                                               |
| `appearance`     | ``Record<`--hp-${string}`, string> \| undefined`` | No                                                  | None: the Environment's own look                                                    | Published `--hp-*` tokens set on the form's root.                                              |
| `returnUrl`      | `string \| undefined`                             | No                                                  | This page, without its query                                                        | Where linking a social account comes back to: one of the Environment's **Redirect URLs**.      |

| Output         | Type                                | Description                                                                                                                                 |
| -------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessionEnded` | `EventEmitter<AccountSessionEnded>` | There is no session, or it ended while the form was open. `reason` is `"ended"` or `"signed-out-everywhere"`. The form does not navigate.   |
| `screenChange` | `EventEmitter<AccountScreen>`       | The form moved to another screen ([the screen names](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api)). |

The outputs run change detection with or without zone.js. In both components a new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance`, `returnUrl` or (on `<canopy-sign-in-form>`) `organization` mounts it again. The same `--hp-*` tokens in a new object do not. Change detection with the same inputs sends nothing.

**The handle and the events.** Neither component exposes the [browser form's handle](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api): each holds it, and answers to inputs and outputs instead.

| Browser handle or event                                    | In `<canopy-sign-in-form>` and `<canopy-account-form>`                                                                                                                                       |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready`                                                    | Not exposed.                                                                                                                                                                                 |
| `screen`                                                   | `(screenChange)` emits each screen the form moves to.                                                                                                                                        |
| `setLanguage()`                                            | A new `language` input. Taking it away follows the browser's language again.                                                                                                                 |
| `showScreen()`                                             | A new `initialScreen` input. Before the first screen is drawn, it replaces only an opening screen: a social return, an emailed link or a social account link the page was opened by is kept. |
| `unmount()`                                                | Destroying the component.                                                                                                                                                                    |
| `canopy-sign-in:signed-in`, `canopy-account:session-ended` | `(signedIn)` and `(sessionEnded)`, and the DOM event, which bubbles out of the component's element.                                                                                          |

## Permissions

`*canopyCan` and `CanopyPermissions.can` answer whether the person holds `permission` at `nodeId` (walking its ancestors), or anywhere in the Environment without one. `allowed` is `false` until the answer arrives and on an error, so nothing appears that the person cannot use.

The checks are `@canopy-io/browser`'s: those made together go in one request, the commonest are answered from the token with no request, and answers are held until the token changes, so change detection asks nothing new. [What a check costs](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#permissions) has the detail, including the `permissions` scope that lets the token answer.

These checks decide what a page shows. Your API still verifies the access token and authorizes every request it receives.

## Errors

`CanopyAuth.error()` is Canopy's last refusal (`CanopyAuthError`; `error.needsSignIn` means show the sign-in button), or a `CanopyConnectionError` when Canopy could not be reached, which a browser also reports for a cross-origin refusal: check **Allowed web origins**. A permission check's error is on its own signal. The codes are listed under [Errors](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#errors) in `@canopy-io/browser`.

## Learn more

- [Hosted Login for single-page apps](https://canopy-io.com/docs/authentication/hosted-login#single-page-and-mobile-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)

## License

MIT © Canopy IO
