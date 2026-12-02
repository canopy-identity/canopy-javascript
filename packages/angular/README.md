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

## API

**Providers**

- `provideCanopy(options)` takes the browser client's options, or `client` with one you created to share with code outside Angular. Before the first navigation it finishes a sign-in Canopy has just answered, or resumes the session silently, and puts the page the sign-in started on in the address bar, so the router lands there. `resume: false` never sends a visitor to Canopy, for public apps. On the server it does nothing.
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

- `<canopy-sign-in-form>` (`CanopySignInFormComponent` from `@canopy-io/angular/sign-in-form`, standalone) takes `client`, or `publishableKey` and `baseUrl`, and `language`, `initialScreen`, `organization`, `appearance` and `returnUrl`, as [`mountSignIn`](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api) takes them. `(signedIn)` and `(screenChange)` run change detection with or without zone.js. Change detection with the same inputs sends nothing.
- `<canopy-account-form>` (`CanopyAccountFormComponent` from `@canopy-io/angular/account-form`, standalone) takes `client`, or `publishableKey` and `baseUrl`, and `language`, `initialScreen` (`"security"` or `"profile"`), `appearance` and `returnUrl`, as [`mountAccount`](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#api) takes them. `(sessionEnded)` and `(screenChange)` run change detection with or without zone.js. A new `language` or `initialScreen` is shown where the form stands; a new client, key, base URL, `appearance` or `returnUrl` mounts it again. Change detection with the same inputs sends nothing.

## Permissions

`*canopyCan` and `CanopyPermissions.can` answer whether the person holds `permission` at `nodeId` (walking its ancestors), or anywhere in the Environment without one. `allowed` is `false` until the answer arrives and on an error, so nothing appears that the person cannot use.

The checks are `@canopy-io/browser`'s: those made together go in one request, the commonest are answered from the token with no request, and answers are held until the token changes, so change detection asks nothing new. [What a check costs](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#permissions) has the detail, including the `permissions` scope that lets the token answer.

These checks decide what a page shows. Your API still verifies the access token and authorizes every request it receives.

## Errors

`CanopyAuth.error()` is Canopy's last refusal (`CanopyAuthError`; `error.needsSignIn` means show the sign-in button), or a `CanopyConnectionError` when Canopy could not be reached, which a browser also reports for a cross-origin refusal: check **Allowed web origins**. A permission check's error is on its own signal. The codes are listed under [Errors](https://github.com/canopy-identity/canopy-javascript/tree/main/packages/browser#errors) in `@canopy-io/browser`.

## Learn more

- [Hosted Login for single-page apps](https://canopy-io.com/docs/authentication/hosted-login#single-page-and-mobile-apps)
- [Direct API](https://canopy-io.com/docs/authentication/direct-api)
- [Changelog](./CHANGELOG.md): the package is pre-1.0, so a minor version may carry a breaking change. Read the entry before upgrading.

## License

MIT © Canopy Identity Inc.
