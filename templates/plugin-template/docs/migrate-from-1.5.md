# Migrating a release/1.5 template app to 1.6 and later

Audience: apps generated with `npm create @vertesia/plugin` from the release/1.5 template line
(`@vertesia/ui` 1.5.x). This guide covers configurable authentication, app-owned branding, loading
screens, and development workspace selection. Apps that Vertesia hosts through AppGen also move to
[the sandboxed service runtime](#appgen-apps-hosted-by-vertesia-the-sandboxed-service-runtime).
It is a focused template migration, not a complete SDK breaking-change inventory. Apps still on 1.4 should first
follow [the 1.4 migration](migrate-from-1.4.md).

The changes below arrived in 1.6 and still apply on later releases. Migrate straight to your platform's
current release: there is no need to stop at 1.6 first.

An app already on the 1.6 template or later needs no template change to sign in from localhost: run
`vertesia apps local link` in its folder, as step 5 describes.

## Background: what changed

- Authentication can use the central broker or direct Firebase sign-in, configured through build
  environment variables. Trusted iframe hosting continues to use the host token handshake.
- One app-owned branding configuration supplies the login, authentication and permission loaders,
  tool-server admin loaders, and pre-React loading screen. The default layouts are shared with the UI library.
- Logos, colors, fonts, copy, and loading-logo animation can change without editing those layouts.
  Full component replacements are an explicit opt-in.
- Account and project environment defaults select the development workspace before authentication,
  avoiding manual selection when the user has access.
- The app's OAuth permissions are declared once, as `oauth_scopes` on its app record in Vertesia, not in
  its code. Changing them needs no rebuild, and installing the app needs no admin approval.

The migration requires a one-time update to template wiring. Afterward, keep your customizations in
`src/modules/app/branding/` when upgrading the template. Preserve your app routes, resources, identity,
and deployment settings; do not replace the entire app with a fresh scaffold.

## Migration steps

### 1. Upgrade dependencies together

Upgrade the app's `@vertesia/*` dependencies and dev dependencies to the same published release
cohort (1.6 or later), including `@vertesia/ui`, `@vertesia/tools-admin-ui`, `@vertesia/client`,
`@vertesia/common`, `@vertesia/tools-sdk`, `@vertesia/build-tools`, and `@vertesia/plugin-builder`, and
`@llumiverse/common` to the version that cohort pins. If Vertesia's App Builder maintains the app, use the versions a new app
of your Vertesia platform gets today, which the App Builder reads from its current template.

The new template imports exports that older packages do not provide. In particular, the updated admin
UI requires `BrandedLoadingIndicator` from the matching UI package. Use a published prerelease of that
cohort if testing before its stable release is available; upgrading template files alone is insufficient.

### 2. Add the app-owned branding directory

Create `src/modules/app/branding/index.ts`:

```ts
import { defineAppBranding } from '@vertesia/ui/boot';

export default defineAppBranding({
    name: 'My App',
    logo: {
        light: './assets/logo-light.svg',
        dark: './assets/logo-dark.svg',
        alt: 'My App',
    },
    loadingIcon: { light: './assets/loading.svg' },
});
```

Add those assets beside the configuration. Paths resolve relative to this file and are embedded by
the Vite adapter, including for first paint and gateway version paths. Missing local assets fail the
build. To retain the template's Vertesia appearance, copy its branding configuration: it references
`@vertesia/ui/assets/*`, which the adapter embeds from the installed UI package.

The 1.5 template kept the app's logos and icon in `public/logo-light.png`, `public/logo-dark.png`,
`public/icon.svg`, and `public/favicon.ico`. If the app replaced any of them with its own, they are the
app's branding: move them into `src/modules/app/branding/assets/` and point `logo`, `loadingIcon` and
`favicon` at them before anything else, so the app keeps its look. Then remove the `public/` copies once
no custom code references them, and remove the hardcoded favicon link from `index.html`; the configured
`favicon` now supplies it.

Create `src/modules/app/branding/screens.ts`:

```ts
import type { AuthScreens } from '@vertesia/ui/shell';

export const appAuthScreens: AuthScreens = {};
```

Leaving this empty uses the shared layouts. Move any earlier custom login/loading components into
this directory and export them as `SignIn`, `Loading`, or `Permissions` only when their layout must
be different. Keep sign-in `children` and permission recovery `onAction` reachable.

### 3. Connect branding to both Vite targets

Merge these imports into `vite.config.ts`:

```ts
import { createAppBrandingPlugin } from '@vertesia/ui/boot/vite';
import branding from './src/modules/app/branding';
```

Add this plugin to **both** the app/dev and library build plugin arrays:

```ts
createAppBrandingPlugin(branding, new URL('./src/modules/app/branding/index.ts', import.meta.url)),
```

The adapter supplies `virtual:vertesia-branding` and injects the pre-React boot screen. Remove any
previous hand-written loading overlay, its styling, and its boot initialization from `index.html`
or Vite HTML transforms, so two boot screens do not compete. With `@vertesia/ui` 1.8 or later, also remove the inline
script that sets the language of the page: the boot screen does it, for the languages of `branding.languages`. Keep the root element, main script,
import-map marker, and stale-asset-recovery marker.

Optionally add the [build checks](../README.md#build-checks) after it, and fix or mark what they report. They need `@vertesia/ui` 1.8 or
later, Vite 8 and `@biomejs/biome` (2.6.11 or later) in the `devDependencies`:

```ts
import { createAppChecksPlugin } from '@vertesia/ui/checks/vite';

createAppChecksPlugin({ languages: branding.languages }),
```

Add the virtual module declaration to `src/imports.d.ts`:

```ts
declare module 'virtual:vertesia-branding' {
    const branding: import('@vertesia/ui/boot').AppBranding;
    export default branding;
}
```

Ensure the Node/Vite TypeScript configuration includes the `DOM` library, as the current template's
`tsconfig.node.json` does. Preserve React deduplication and merge the current dev prebundling settings
into any existing lists:

```ts
optimizeDeps: { include: ['html-parse-stringify', 'use-sync-external-store/shim'] },
resolve: { dedupe: ['react', 'react-dom'] },
```

Keep existing aliases and other Vite options. The prebundling applies to ordinary `pnpm dev` too,
not only a special linked-SDK mode. Keep the UI and tools-admin source paths in your Tailwind entry
so shared layout and animation classes are generated; see [the current CSS entry](../src/ui/index.css).

### 4. Wire the shell and environment

In `src/ui/shell/AppEntry.tsx`, import:

```ts
import branding from 'virtual:vertesia-branding';
import { appAuthScreens } from '../../modules/app/branding/screens';
```

Pass them to the existing shell, preserving its children and other props:

```tsx
<VertesiaShell branding={branding} authScreens={appAuthScreens} preserveSignInPath>
    {/* Keep your existing routes and providers here. */}
</VertesiaShell>
```

For the service module, apply the same change to `src/modules/service/ui/AppEntry.tsx`, importing
screens from `../../app/branding/screens`. Do not edit generated `src/ui/app-ui-entry.tsx` to select a
different entry.

The 1.5 service entry passes only the build-time development token (`authToken={devAuthToken}`). A host
that signs the page in before it loads defines `window.__VERTESIA_AUTH_TOKEN__` instead: Vertesia's App
Builder checks and test browsers do. Read that token first, so those browsers reach the app rather than
a sign-in page:

```tsx
const globalValues = globalThis as Record<string, unknown>;
const injectedAuthToken =
    typeof globalValues.__VERTESIA_AUTH_TOKEN__ === 'string' ? globalValues.__VERTESIA_AUTH_TOKEN__ : undefined;
const devAuthToken = import.meta.env.DEV ? import.meta.env.VITE_VERTESIA_AUTH_TOKEN : undefined;
const runtimeAuthToken = injectedAuthToken ?? devAuthToken;

// Replaces `devAuthToken ? AppRoot : ProtectedAppRoot`.
const GatewayAppRoot = runtimeAuthToken ? AppRoot : ProtectedAppRoot;

// In AppEntry, in place of authToken={devAuthToken}:
<VertesiaShell branding={branding} authScreens={appAuthScreens} authToken={runtimeAuthToken} preserveSignInPath>
```

Keep the rest of the entry: its routes, `AppVersionScope` and runtime configuration setup. The complete
working version is [the template service entry](../src/modules/service/ui/AppEntry.tsx).

In `src/ui/env.ts`, import the virtual branding and use `branding.title ?? branding.name` for the
document title and `Env.init` name. Keep the existing required Studio, Zeno, and STS endpoints and
`authTokenProvider: requestIframeHostAuthToken`. Make these two changes to the initialization:

```ts
// Add inside the existing endpoints object:
auth: import.meta.env.VITE_AUTH_SERVER_URL?.trim() || undefined,

// Pass Vite's environment as the second argument:
Env.init(props, import.meta.env);
```

Here `props` means your existing initialization object; these are edits to that initializer, not a
replacement file. The complete working version is
[the template environment module](../src/ui/env.ts). Passing `import.meta.env` enables the Firebase
and default workspace settings below. No environment values should be hardcoded into page components.

### 5. Choose authentication and development defaults

If Vertesia's App Builder maintains the app, skip the region choice and the localhost OAuth client
below: the platform knows the app's environment. The App Builder sets `.env.app`'s endpoint and sign-in
settings to those a new app of the platform gets, and versions that Vertesia hosts sign their users in
through the app gateway, whose configuration takes precedence over these build settings.

Central authentication is the default. The 1.6 bootstrap CLI asks for your region and writes
`VITE_AUTH_SERVER_URL` alongside the Studio, Zeno, and STS URLs in `.env.app`.
Newly generated apps need no manual authentication URL setup. Local browser sign-in additionally
requires a registered public development OAuth client; the template no longer falls back to the
legacy fragment-token broker flow on localhost.

For an existing 1.5 app, add the regional auth setting to its existing `.env.app` when adopting this
wiring (the CLI does not rewrite an already generated app):

| Region         | `VITE_AUTH_SERVER_URL`          |
| -------------- | ------------------------------- |
| US (`us1`)     | `https://auth.us1.vertesia.io/` |
| Europe (`eu1`) | `https://auth.eu1.vertesia.io/` |

The CLI's development mode uses `https://auth.dev1.vertesia.io/` with its development API endpoints.
The auth URL selects the central broker; `VITE_VERTESIA_STS_URL` still selects the token service.

The bootstrap CLI uses the same `~/.vertesia/dev` marker file as the Vertesia CLI. When present,
its region menu also offers `dev1` and `dev2`, with their matching API and STS endpoints.
`dev2` currently uses the shared central auth broker. The marker only exposes region choices;
`--dev` remains a separate scaffold option that applies its development dependency and endpoint defaults.

To use direct Firebase authentication, contact Vertesia. Vertesia must configure it for your
deployment and provide the required settings. Central authentication remains the default.

Put these settings in `.env.app.local` for local development, or in Vercel's build environment.
Restart Vite after changing local settings; rebuild and redeploy after changing deployment settings.
`VITE_*` values are public browser configuration, never service-account credentials. Valid gateway
runtime authentication configuration takes precedence over build settings, and embedded apps retain
host-token authentication.

The app signs in with its own OAuth client, which Vertesia creates from the app record:

- **Local development:** run `vertesia -p my-profile apps local link` in the project folder. It installs the app in the
  profile's project if it is not, registers `https://localhost/`, which the token service accepts on any port, and
  writes the client ID, account and project into `.env.app.local`. The README's
  [Prerequisites](../README.md#prerequisites) list the permissions it needs, and its
  [Local development](../README.md#local-development) section has the manual steps for a CLI without this command.
- **Deployments:** add the deployment's callback, such as `https://your-app.vercel.app/app`, in the app's settings in
  Vertesia or with `vertesia apps callbacks add`; wildcard callbacks are rejected. Then set the client ID shown in the
  installed app's settings in the deployment's build environment.

Both end up with this setting:

```dotenv
VITE_OAUTH_CLIENT_ID=vts_your_app_client_id
# Optional: development defaults to https://localhost:<port>/, built apps to /app.
# VITE_OAUTH_REDIRECT_URI=https://localhost:5173/
```

`VITE_APP_NAME` must be the name of the app this client belongs to. The token service knows the app only
from the client ID, and grants the signed-in user that app alone; the page then looks for `VITE_APP_NAME`
among the apps it was granted. With the client of one app and the name of another, sign-in succeeds and
the app shows **Access Denied** with no project to choose from. The app must also be installed in the
project you select.

Use the same client ID for every deployment and installation of the app. No client secret belongs in the
browser. To use a public client registered in **Apps Accessing Vertesia** instead, or the template's
metadata endpoint (`api/oauth-client.ts`, never selected automatically), see the README's standalone
authentication section, which also covers scope settings and preview callback rules.

Keep the required `VITE_VERTESIA_STUDIO_URL`, `VITE_VERTESIA_ZENO_URL`, and `VITE_VERTESIA_STS_URL`.

Declare the app's permissions as `oauth_scopes` on its app record, not in code. Sign-in then works this way:

- A registered client ID with no `VITE_OAUTH_SCOPES` asks for its client's registered default scopes
  (`useClientDefaultScopes` in `src/ui/env.ts`). For an installed app's client these follow the app record. A
  development client registered with no default scopes signs people in with no project data access, so set its
  default scopes to the app's permissions.
- The public CIMD endpoint (`api/oauth-client.ts`) requests sign-in and session renewal only, unless its
  deployment sets `APP_OAUTH_SCOPES`.
- Set `VITE_OAUTH_SCOPES` only to request fewer scopes than the record allows.

If your app was generated from an earlier 1.6 template and has `src/app-permissions.ts`, delete it and take
the template's `vite.config.ts`, `src/ui/env.ts`, `src/ui/oauth-scope-override.ts`, `src/tool-server/config.ts`
and `api/oauth-client.ts` wiring. Copy the scopes it declared to the app record first: until you do, a scope it
declares beyond the record is granted only to installations where someone approved it earlier, and dropped at
sign-in everywhere else.

To skip manual workspace selection during development, add:

```ini
VITE_VERTESIA_ACCOUNT_ID=your-vertesia-account-id
VITE_VERTESIA_PROJECT_ID=your-vertesia-project-id
```

`vertesia profiles show <profile> | jq -r '.account, .project'` prints the account and project of a CLI
profile, and `vertesia projects` lists the projects you can use with their IDs.

These are Vertesia IDs, distinct from the Firebase project ID. Explicit URL selections (`?a=...&p=...`)
override the entire configured pair; otherwise configured IDs take precedence over browser history.
A project-only default does not reuse an unrelated cached account. These defaults do not bypass
permissions: the app still needs to be registered, installed in the selected project, and accessible
to the signed-in user. Add the two optional fields to your `ImportMetaEnv` declaration if needed.

### 6. Customize motion and optionally enable previews

For a logo that should dim rather than rotate:

```ts
loadingIcon: {
    light: './assets/loading.svg',
    animation: 'my-app-dim 2s ease-in-out infinite',
    keyframes: '@keyframes my-app-dim { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }',
},
```

This configuration applies to boot and shared branded loaders, including permissions and the admin
UI. Use `animation: 'none'` for a static logo; omit it for default motion. Reduced-motion preferences
disable animation. Custom screen components own their own motion.

For visual previews, merge the development-only preview branch from [the current main entry](../src/ui/main.tsx)
before mounting your normal app. It uses the shared `mountAuthScreenPreview` helper without mounting
session providers. Merely upgrading the dependency does not enable these query parameters in an old entry.

Once wired, inspect `/?__vertesia_auth=email`, `pending`, `loading`, `permissions`, and
`permission-error` using the gallery selector. Inspect first paint with `/?__vertesia_boot=slow`,
optionally adding `&__vertesia_boot_theme=light` or `dark`. Preview forms are inert; they do not test
an actual authentication round trip. Keep preview imports behind `import.meta.env.DEV`.

For custom HTML/CSS before React mounts, use `boot: { html: './boot.html', styles: './boot.css' }`
in the branding configuration. See [the branding reference](../README.md#fully-custom-layouts) for
recovery controls and asset handling. Do not reintroduce a second inline loader in `index.html`.

### 7. Rebuild, redeploy, and verify

Run your app's declared lint, typecheck, tests, and production build scripts. For the current template:

```bash
pnpm check
pnpm build
```

Run the app-owned unit test script (for example, `pnpm test:unit` if your app declares it);
the ungenerated repository scaffold has no application test suite. If using service hosting, also run `pnpm service:build`. Run the app's Playwright primary-flow suite
against the deployment under test. Check these cases manually as well:

- Standalone OAuth: localhost uses its registered development client; Vercel uses CIMD or its
  registered deployment client. Sign-in and logout preserve the return path. Missing local client
  configuration shows setup instructions instead of starting a legacy broker redirect.
- Standalone Firebase: the branded login appears locally and after deployment; provider sign-in returns
  successfully and STS accepts the token.
- Embedded: the host handshake still authenticates without an unnecessary standalone redirect.
- Permissions: a signed-in user's token carries the permissions on the app record, limited to the user's own.
- Workspace defaults: a fresh browser session enters the configured accessible project; explicit URL
  selections win, and inaccessible projects still show recovery rather than granting access.
- Loading: boot, authentication, permissions, and admin resource pages show the configured branding.
  Fast admin requests avoid flashing a loader; slow loaders animate and disappear when content is ready.
- Appearance: check light/dark themes, reduced motion, slow-load recovery, and custom code overrides.
- Accessibility: each page has one `main` element. `AppLayout` has it, and `ViewExperience` no longer does: a layout
  of your own needs a `main` around the page.
- Production: deep links and branding assets work at the deployed base path, and preview query
  parameters do not replace the real app.

## AppGen apps hosted by Vertesia: the sandboxed service runtime

> **Applies only to apps that Vertesia hosts through AppGen**: apps whose versions Vertesia builds and
> publishes with target `service` and serves from the Vertesia app gateway (apps generated with the
> `appgen` module, or with the `service` module and published to Vertesia).
>
> **Skip this section if you host the app yourself.** A tool server deployed to Vercel or your own
> infrastructure, or run with `pnpm dev` on localhost, keeps running on Node with the regular SDK and
> needs none of these steps. Static (UI-only) AppGen versions are unaffected as well. The one 1.6
> addition a self-hosted tool server can adopt is `context.scratch` ([S4](#s4-use-contextscratch-for-temporary-files)).

### Background: what changed

Service versions hosted by Vertesia now run in a sandboxed [workerd](https://github.com/cloudflare/workerd) runtime:
a fresh isolated process for every request, Web-platform APIs only, and no Node.js built-ins. The
caller's credential never enters that process: `context.getClient()` reaches the Vertesia API through
the platform, which applies the caller's identity and permissions. Tools can call public HTTP(S)
services directly with `fetch`.

The publish build now produces a second bundle, `lib/server-sandbox.js`, and validates it in the
pinned workerd before the version is stored. Service versions published from a 1.5 app have no such
bundle and are rejected with `422 Republish this app with the sandbox-compatible service builder`.
Every Vertesia-hosted service app must be rebuilt and republished once.

### S1. Upgrade dependencies

Complete [step 1](#1-upgrade-dependencies-together). The 1.6 `@vertesia/tools-sdk` provides the
`@vertesia/tools-sdk/sandbox` entry point and `context.scratch`.

### S2. Take the template's service builder

The publish pipeline runs **your app's copy** of the service builder with `--sandbox`. A 1.5 copy
ignores that flag, and the build fails because `lib/server-sandbox.js` is missing.

1. Replace `src/modules/service/scripts/build-server-esbuild.mjs` with
   [the current template version](../src/modules/service/scripts/build-server-esbuild.mjs). Its
   `--sandbox` mode bundles `src/tool-server/server.ts` for the browser platform and swaps
   `@vertesia/tools-sdk` for `@vertesia/tools-sdk/sandbox`.
2. Add the script and the pinned workerd. No template command runs workerd: `build:sandbox` only
   bundles. The pin keeps the version you install the same as the one the sandbox runtime uses: take
   the version [the template's package.json](../package.json) pins, which the example below may lag.

```json
{
    "scripts": {
        "build:sandbox": "node src/modules/service/scripts/build-server-esbuild.mjs --sandbox"
    },
    "devDependencies": {
        "workerd": "1.20261002.1"
    }
}
```

Without the dev dependency the publish build provisions the same workerd version itself.

### S3. Make tool-server code sandbox-compatible

Everything reachable from `src/tool-server/server.ts` is bundled into the sandbox. `server-node.ts`
remains the Node entry for local and self-hosted serving and is not part of that bundle.

| 1.5 pattern                                                        | 1.6 replacement                                                                                                                                                       |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node:os` `tmpdir()`, or temp files that outlive one call          | `context.scratch` (S4)                                                                                                                                                |
| `eval` or `new Function`                                           | Explicit parsing; code generation from strings is disabled. See the template's [calculator tool](../src/modules/examples/resources/tools/calculator/calculator.ts)    |
| `loadToolsFromDirectory`, `loadSkillsFromDirectory`                | Static imports and `?skills` imports, as the template's resource indexes do                                                                                           |
| Forwarding `context.token`, or building a `VertesiaClient` from it | `await context.getClient()`; in the sandbox `context.token` is a placeholder, not a credential                                                                        |
| `process.env` values                                               | Compile non-secret constants into the bundle. Declare credentials in the tool's `required_secrets`: they arrive in `payload.metadata.secrets` (agent tool calls only) |
| Native addons, `child_process`, worker threads                     | Not available in the sandbox. Keep that code on a self-hosted tool server                                                                                             |

`pnpm build:sandbox` fails on an unresolvable import; the publish-time validation also rejects a
bundle that cannot load in workerd.

#### Node.js built-ins and WebAssembly

The template builder declares two optional runtime features in `lib/server-sandbox.json`, next to
the bundle. A version that uses neither has no descriptor and runs exactly as before.

- **Node.js built-ins.** Importing a `node:*` module (or a bare built-in name such as `crypto` that no
  installed package provides) turns on the runtime's Node.js compatibility for that version: `Buffer`,
  `node:crypto`, `node:stream`, `node:events`, `node:util`, `node:path`, `AsyncLocalStorage`, and a
  `node:fs` limited to the bundle (read-only) and a `/tmp` that lasts one request. `process.env` stays
  empty. Network modules follow the outbound rules below: the `http` and `https` clients
  work, raw `node:net`/`node:tls` sockets are refused. `child_process`, `worker_threads` and `vm` are
  stubs that throw.
- **Precompiled WebAssembly.** Import a `.wasm` file (`import wasm from './engine.wasm'`) to receive a
  compiled `WebAssembly.Module`, then instantiate it with `WebAssembly.instantiate(wasm, imports)`. The
  builder copies it to `lib/sandbox-modules/` and the runtime loads it as a module. Compiling
  WebAssembly from bytes at runtime (`WebAssembly.compile`, `instantiate(bytes)`, `instantiateStreaming`)
  stays refused, so a library that fetches or inlines its `.wasm` needs its loader pointed at the
  imported module. A version may hold up to 8 modules, 16 MiB in total. The Node build, the Vite
  dev server and `start` (the `wasm` transformer of `vertesia-build`) give the same import a
  `WebAssembly.Module`, so the code runs unchanged locally. In the dev server, a package whose own code
  imports a `.wasm` file this way goes in `ssr.noExternal` of `vite.config.ts`; Vite otherwise leaves it to
  Node, which loads `.wasm` files as instances. `start` handles `.wasm` files of your own sources only.

These features need a template builder that writes the descriptor (copy
`src/modules/service/scripts/build-server-esbuild.mjs` from the 1.6 template) and a Vertesia release
whose runtime advertises them; publishing refuses a version that needs a feature the runtime lacks.
An older Vertesia release publishes the bundle without its descriptor: a version that needs these
features and was published before the upgrade must be published again after it.

### S4. Use `context.scratch` for temporary files

`context.scratch` is temporary storage private to one request, with the same behavior in the sandbox
and on Node, so the same tool code runs in both:

```ts
async run(payload, context) {
    await context.scratch.put('work/page-1.html', html);
    await context.scratch.putJson('work/state.json', { page: 2 });
    const state = await context.scratch.getJson<{ page: number }>('work/state.json');
    const files = await context.scratch.list(); // [{ key, size, contentType }]
    await context.scratch.delete('work/page-1.html');
}
```

Keys are `/`-separated relative paths. Storage starts empty and is discarded when the request ends;
write anything that must outlive it as an agent artifact or a file through `context.getClient()`.
Failures throw a `ScratchError` with code `quota_exceeded`, `invalid_key`, or `unavailable`. The quota
is 128 MiB by default, as on Vertesia-hosted deployments. Set
`VERTESIA_SCRATCH_MAX_BYTES` on Node to match the deployment you target.

Unit tests that construct a `ToolExecutionContext` by hand must now supply one:

```ts
import { createMemoryScratch } from '@vertesia/tools-sdk';

const context = { token, payload, getClient: async () => client, scratch: createMemoryScratch() };
```

### S5. Respect the runtime limits

Each request runs in a fresh process under limits set by the deployment, by default a deadline of up
to 240 s, about 512 MiB of memory, 1,024 outbound calls with at most two in flight,
16 MiB per outbound request or response body, 8 MiB for the request the app receives and the response it
returns, 8 MiB of bundled JavaScript, and 128 MiB of scratch storage. Nothing persists between
requests and work stops when the response is sent: keep state in Store objects or files through
`context.getClient()`, and run long or stateful work on a self-hosted service. Outbound
`fetch` may use HTTP or HTTPS on any port, but private, loopback, and link-local addresses are
blocked: a tool that calls a service on `localhost` or a private network during development will fail
when hosted. Remote responses must not be compressed; the runtime requests identity encoding.

### S6. Rebuild, republish, and verify

The current sandbox build minifies `lib/server-sandbox.js`, preserving function and class names.
The hosted bundle-size check measures this final file, not the source tree or the unminified build.
Existing apps need the updated `src/modules/service/scripts/build-server-esbuild.mjs` and a new version build.
The default allowance remains 8 MiB; only deployment operators can change it, not the app manifest.
Configured allowances must be integer byte counts between 4 MiB (4194304) and 32 MiB (33554432).
Bundles themselves can be smaller than 4 MiB; the minimum applies to the configured allowance.
If an operator confirms a different hosted allowance, mirror it locally with `APP_RUNTIME_MAX_BUNDLE_BYTES`
when running `test:sandbox` or `serve:sandbox`. This local setting does not change the hosted deployment,
HTTP body limits, or worker memory. The independent `APP_RUNTIME_MAX_BODY_BYTES` setting mirrors the
decoded request/response body allowance in the local harness (8 MiB by default).

```bash
pnpm service:build
pnpm build:sandbox
```

Confirm that `lib/server-sandbox.js` was produced, then publish a new version with target `service`
and promote it. Exercise each tool through an agent or the app's API: Vertesia API calls, remote
calls, and scratch usage. Earlier service versions keep returning `422` until they are replaced.

## FAQ

**Must I adopt custom branding to upgrade dependencies?**
No. Branding is optional. The steps above enable the new template experience; leave your current
shell wiring in place if you only need an SDK upgrade, then adopt the configuration separately.

**Which files should I keep during the next template upgrade?**
Keep `src/modules/app/branding/`, its assets, and your other app-owned modules. Merge shared shell,
Vite, and entry-point updates. Routine branding should no longer require changes to those shared files.

**Why do I still see an account/project selector?**
Check that `Env.init` receives `import.meta.env`, that the dev server was restarted, and that URL
parameters are not overriding the defaults. An access-denied selector can also mean the configured
project does not have the app installed or the current user lacks access. If it offers no project at all,
check that `VITE_APP_NAME` is the name of the app whose client ID is in `VITE_OAUTH_CLIENT_ID`: an app that
signs in with another app's client is granted that other app, not itself.

**Does my Vercel, self-hosted, or localhost tool server need the service runtime changes?**
No. The sandboxed runtime only hosts AppGen service versions on Vertesia. Self-hosted tool servers run
on Node with the regular SDK; upgrading to 1.6 or later there is only needed for `context.scratch`.

**Why does my existing Vertesia-hosted service version return 422?**
It was built without the sandbox bundle. Follow [the service runtime steps](#appgen-apps-hosted-by-vertesia-the-sandboxed-service-runtime) and republish.
