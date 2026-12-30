# Vertesia Plugin Template

A unified template for building Vertesia plugins with a **Hono tool server** (backend) and **React UI plugin** (frontend), built and deployed as a single unit.

## Upgrading an existing app

- [From 1.5 to 1.6 and later: authentication, branding, workspace defaults, and (AppGen-hosted apps only) the sandboxed service runtime](docs/migrate-from-1.5.md)
- [From 1.4 to 1.5: iframe hosting and configurable auth](docs/migrate-from-1.4.md)

### AppGen compatibility metadata

The `vertesia-appgen` field in `package.json` identifies the generated template and advertises
versioned runtime features. Production builds copy it into the immutable app-version manifest, so
App Builder can disable functionality that an older generated app cannot honor.

- Increment the template `version` for a new generated-template migration.
- Add or increment a `runtime_features` entry only when App Builder and the generated app share a
  versioned runtime protocol.
- Gate platform functionality on its runtime feature version, not only on the overall template
  version, so apps can adopt migrations independently.

## What You Can Build

- **Tools** -- executable functions invoked by AI agents (API integrations, data processing)
- **Skills** -- markdown-defined AI capabilities with optional widgets
- **Interactions** -- templated or agent-based prompts for workflows
- **Content Types** -- schema definitions for structured data in Vertesia's store
- **Templates** -- rendering templates for document generation
- **MCP Providers** -- Model Context Protocol integrations
- **Hooks and subscriptions** -- lifecycle setup and event-driven app behavior
- **UI Plugin** -- custom React pages integrated into the Vertesia platform

## Modules

The default scaffold is intentionally small. User-owned app code always lives in `src/modules/app`.
Other modules can be selected when scaffolding to start from a richer feature set:

```bash
vertesia apps local init my-plugin --modules assistant
vertesia apps local init my-plugin --modules content-app
vertesia apps local init my-plugin --modules service,assistant
```

- `app` is always active and owns the root route `/` plus user-owned resources.
- `assistant` adds assistant/chat UI routes and providers.
- `content-app` adds a content-oriented UI, content types, interactions, processes, and helper scripts.
- `examples` adds tool-server resource examples without app business logic.
- `service` configures the app entry and service build scripts for app-gateway-hosted apps.
- `appgen` is a virtual module for appgen-created apps and includes `service`.

Generated wiring files connect active modules: `src/tool-server/app-server-modules.ts`,
`src/ui/app-ui-modules.tsx`, and `src/ui/app-ui-entry.tsx`. Do not hand-edit these files in generated apps;
change module route/provider/resource exports instead.

## Prerequisites

The app must be registered in Vertesia and installed in a project before anyone can sign in to it. Apps created
through App Builder already are. For local development, the [Vertesia CLI](https://docs.vertesiahq.com/cli) does it in
one command, against the environment and project of your CLI profile (`vertesia profiles list`):

```bash
vertesia -p my-profile apps local init my-plugin
cd my-plugin
{{PM_RUN}} dev
```

`apps local init` creates the project from this template with the profile's Vertesia URLs in `.env.app`, creates the app
`my-plugin` and installs it in the profile's project, registers `https://localhost/` as a callback so `{{PM_RUN}} dev`
can sign in on any port, writes `VITE_VERTESIA_ACCOUNT_ID`, `VITE_VERTESIA_PROJECT_ID` and `VITE_OAUTH_CLIENT_ID` into
`.env.app.local`, and installs the dependencies. `vertesia apps local init --help` lists its options.

In a clone of an existing app, or to develop against another profile, run in the project folder:

```bash
vertesia -p my-profile apps local link
```

It reads the app name from `VITE_APP_NAME` in `.env.app.local`, or else in `.env.app`, creates the app if the profile's
environment has none of that name, installs it in the profile's project if it is not, and registers `https://localhost/`
as a callback, which creates the app's OAuth client. It then writes `VITE_VERTESIA_ACCOUNT_ID`,
`VITE_VERTESIA_PROJECT_ID` and `VITE_OAUTH_CLIENT_ID` into `.env.app.local`, with the profile's Vertesia URLs when
`.env.app` has others. It never replaces a value `.env.app.local` already has: when one differs from the profile, it
names it and leaves the file unchanged. It is safe to run again.

Creating the app, installing it and changing its callbacks need the `app:manage` permission; changing callbacks also
needs every permission the app declares. Giving yourself access to the installation, when installing it did not, takes
`account:admin`, every permission of the app member role and, to find an installation you cannot read, `project:admin`,
all approved at the CLI sign-in. For an app whose UI is open to its members only, ask an administrator. When you lack
the permission for a step other than creating the app, the command says what is missing and goes on with the rest: once
someone with the permission has done that step, run it again. If your CLI has no `apps local` command, update it, or
follow [Local development](#local-development). To change the app's manifest later (title, `endpoint`,
capabilities), use `vertesia apps update`.

Once created, keep the app name in `.env.app`:

```bash
VITE_APP_NAME=my-plugin
```

The template generates this file from the project name, which must match the `name` field in the Vertesia app manifest. It is safe to commit because `VITE_*` values are public build-time UI configuration. Vercel reads it during `vite build --mode app`; use `.env.app.local` for uncommitted local overrides.

Keep the app name aligned across `package.json` `name`, `VITE_APP_NAME`, the app manifest name, and all
`app:<name>:` ids. App-owned content type refs are portable strings such as `app:<app-name>:guide`; pass
that string directly to `client.objects.create({ type, ... })` instead of resolving a project-local ObjectId.
Interactions and activities include the collection name, for example `app:<app-name>:main:summarize_guide`.
Prefer `main` as the default collection unless multiple collections are genuinely useful.

If the app registers backend resources under `src/modules/app/resources` or another active module, build its
versions with target `service`; a `static` version contains only UI assets. Seed demo content from standalone
scripts during development, not from app UI buttons, automatic page-load effects, or `/api/seed` routes.

## Quick Start

```bash
{{PM}} install
{{PM_RUN}} dev          # Vite dev server with API middleware
```

Open <https://localhost:5173> -- the UI loads with HMR, and the tool server API is available at `/api` on the same port.

## Scripts

| Script                            | Runs                                            | Description                                                 |
| --------------------------------- | ----------------------------------------------- | ----------------------------------------------------------- |
| `{{PM_RUN}} dev`                  | `vite dev --mode app`                           | Dev server (HTTPS) with UI HMR + tool server API middleware |
| `{{PM_RUN}} build`                | `tsc + Vertesia build tools + Vite`             | Full production build (lint runs as prebuild)               |
| `{{PM_RUN}} build:server`         | `tsc + Vertesia build tools`                    | Compile tool server and resources to `lib/`                 |
| `{{PM_RUN}} build:ui`             | `vite build (app + lib)`                        | Build both UI targets                                       |
| `{{PM_RUN}} build:ui:app`         | `vite build --mode app`                         | Standalone app to `dist/app/`                               |
| `{{PM_RUN}} build:ui:lib`         | `vite build --mode lib`                         | Plugin library to `dist/lib/plugin.js`                      |
| `{{PM_RUN}} service:build`        | `service:build:ui + lib + service:build:server` | Build Vertesia service deployment artifacts                 |
| `{{PM_RUN}} service:build:ui`     | `vite build --mode app`                         | Build service UI assets to `dist/app/`                      |
| `{{PM_RUN}} service:build:server` | `build-server-esbuild + write-app-package`      | Build bundled service runtime and app package metadata      |
| `{{PM_RUN}} start`                | `build:server + vite preview`                   | Preview production build locally                            |
| `{{PM_RUN}} start:vercel`         | `vercel dev`                                    | Test Vercel deployment locally                              |

## Project Structure

```txt
plugin-template/
├── src/
│   ├── tool-server/
│   │   ├── server.ts              # Hono server (default export)
│   │   ├── server-node.ts         # Standalone Node.js HTTP entry
│   │   ├── config.ts              # Registers generated module collections
│   │   ├── settings.ts            # Plugin settings JSON Schema
│   │   ├── ui-nav-items.ts        # Sidebar navigation config
│   │   └── mcp/                   # MCP provider definitions
│   ├── ui/
│   │   ├── plugin.tsx             # Plugin entry (library build)
│   │   ├── main.tsx               # Standalone dev entry
│   │   ├── shell/                 # Shared app shell/layout/runtime
│   │   ├── app-ui-entry.tsx       # Generated AppEntry selector
│   │   ├── app-ui-modules.tsx     # Generated route/provider aggregator
│   │   └── index.css              # Tailwind CSS 4 entry
│   └── modules/
│       ├── app/                   # User-owned UI and Vertesia resources
│       │   ├── ui/routes.tsx
│       │   └── resources/
│       ├── assistant/             # Optional assistant UI module
│       └── examples/              # Optional example resource module
├── api/
│   └── index.js                   # Vercel serverless adapter
├── vite.config.ts                 # UI + dev server config (uses apiServerPlugin from @vertesia/build-tools/vite)
├── vercel.json                    # Vercel deployment config
└── package.json
```

## Architecture

### Dev Mode (`{{PM_RUN}} dev`)

A single Vite dev server runs at `https://localhost:5173`. The `apiServerPlugin` from `@vertesia/build-tools/vite` mounts the Hono tool server as Connect middleware, so the API is served at `/api` on the same port. Tool server source is loaded via Vite's `ssrLoadModule` with hot reload. Import hooks (`?skill`, `?skills`, `?prompt`, `?raw`, `?template`, `?templates`) are handled by `vertesiaDevServerPlugin` (also from `@vertesia/build-tools/vite`, included automatically by `apiServerPlugin`). HTTPS is required for Firebase authentication.

### Preview Mode (`{{PM_RUN}} start`)

Builds the tool server first, then runs `vite preview` which loads the compiled server from `lib/` as middleware alongside the built UI. Useful for validating production output locally.

### Production Build

| Component   | Build path           | Entry                       | Output               |
| ----------- | -------------------- | --------------------------- | -------------------- |
| Tool Server | Vertesia build tools | `src/tool-server/server.ts` | `lib/`               |
| UI Plugin   | Vite                 | `src/ui/plugin.tsx`         | `dist/lib/plugin.js` |
| UI App      | Vite                 | `src/ui/main.tsx`           | `dist/app/`          |
| Widgets     | Vertesia build tools | `skills/**/*.tsx`           | `dist/widgets/`      |

## Creating Resources

User-owned resources live under `src/modules/app/resources/`. Every resource type follows the same pattern:
create source files, export from a collection, and add the collection to the matching
`src/modules/app/resources/<type>/index.ts` array. The generated `src/tool-server/app-server-modules.ts`
collects active modules, and `src/tool-server/config.ts` imports those generated arrays.

Event hooks are registered under `src/modules/app/resources/hooks/`. App-owned event subscriptions are registered
under `src/modules/app/resources/subscriptions/` and reference an event hook by local name. They do not hardcode a
deployment URL; Studio derives the project-scoped delivery target when the app is installed.

### Tools

Tools are executable functions invoked via API. Three files per tool:

**`schema.ts`** -- interface + JSON Schema:

```typescript
import { JSONSchema } from "@llumiverse/common";

export interface MyToolParams {
  input: string;
}

export const Schema = {
  type: "object",
  properties: {
    input: { type: "string", description: "The input to process" },
  },
  required: ["input"],
} satisfies JSONSchema;
```

**`my-tool.ts`** -- implementation:

```typescript
import {
  ToolExecutionContext,
  ToolExecutionPayload,
} from "@vertesia/tools-sdk";
import { ToolResultContent } from "@vertesia/common";
import { type MyToolParams } from "./schema.js";

export async function execute(
  payload: ToolExecutionPayload<MyToolParams>,
  _context: ToolExecutionContext,
): Promise<ToolResultContent> {
  const { input } = payload.tool_use.tool_input!;
  return { is_error: false, content: `Processed: ${input}` };
}
```

**`index.ts`** -- tool object:

```typescript
import { Tool } from "@vertesia/tools-sdk";
import { execute } from "./my-tool.js";
import { MyToolParams, Schema } from "./schema.js";

export const MyTool = {
  name: "my-tool",
  description: "Processes input",
  input_schema: Schema,
  run: execute,
} satisfies Tool<MyToolParams>;
```

**Collection** (`src/modules/app/resources/tools/my-collection/index.ts`):

```typescript
import { ToolCollection } from "@vertesia/tools-sdk";
import { MyTool } from "./my-tool/index.js";
import icon from "./icon.svg.js";

export const MyTools = new ToolCollection({
  name: "my-collection",
  title: "My Tools",
  description: "A collection of tools",
  icon,
  tools: [MyTool],
});
```

### Skills

Skills are markdown prompts auto-discovered from the filesystem. Create a `SKILL.md` with frontmatter:

```markdown
---
name: my-skill
title: My Skill
description: Does something useful
keywords: keyword1, keyword2
---

You are an AI assistant specialized in ...

## Instructions

1. First instruction
2. Second instruction
```

**Collection** (`src/modules/app/resources/skills/my-collection/index.ts`):

```typescript
import { SkillCollection } from "@vertesia/tools-sdk";
import skills from "./all?skills";

export const MySkills = new SkillCollection({
  name: "my-collection",
  title: "My Skills",
  description: "Skill collection description",
  skills,
});
```

The `?skills` import hook auto-discovers all `SKILL.md` files in the directory.

### Interactions

Two patterns are supported:

**Template-based** (Handlebars prompt in `.hbs` file):

```typescript
import { InteractionSpec } from "@vertesia/common";
import PROMPT from "./prompt.hbs?prompt";
import result_schema from "./result_schema";

export default {
  name: "my_interaction",
  title: "My Interaction",
  description: "What this interaction does",
  result_schema,
  prompts: [PROMPT],
  tags: ["tag1"],
} satisfies InteractionSpec;
```

**Code-based** (inline prompts, used for agents):

```typescript
import { InteractionSpec, TemplateType } from "@vertesia/common";
import { PromptRole } from "@llumiverse/common";

export default {
  name: "my_agent",
  title: "My Agent",
  description: "An agent interaction",
  prompts: [
    {
      role: PromptRole.user,
      content: "You are a helpful assistant...",
      content_type: TemplateType.text,
    },
  ],
  agent_runner_options: { is_agent: true },
} satisfies InteractionSpec;
```

**Collection** (`src/modules/app/resources/interactions/my-collection/index.ts`):

```typescript
import { InteractionCollection } from "@vertesia/tools-sdk";
import myInteraction from "./my_interaction/index.js";
import icon from "./icon.svg.js";

export const MyInteractions = new InteractionCollection({
  name: "my-collection",
  title: "My Interactions",
  description: "Interaction collection",
  icon,
  interactions: [myInteraction],
});
```

### Content Types

Define schemas for structured data stored in Vertesia:

```typescript
import { InCodeTypeSpec } from "@vertesia/common";

export const MyType = {
  name: "my-type",
  description: "Description of this content type",
  object_schema: {
    type: "object",
    properties: {
      title: { type: "string", description: "Title" },
    },
    required: ["title"],
  },
  table_layout: [{ field: "properties.title", name: "Title", type: "string" }],
  is_chunkable: true,
  strict_mode: true,
} satisfies InCodeTypeSpec;
```

### Templates

Rendering templates are auto-discovered from `TEMPLATE.md` files with frontmatter:

```markdown
---
title: My Report
description: Generates a formatted report
tags: [report, document]
type: document
---

## Instructions

Generate a report based on the provided data...
```

**Collection** (`src/modules/app/resources/templates/my-collection/index.ts`):

```typescript
import { RenderingTemplateCollection } from "@vertesia/tools-sdk";
import templates from "./all?templates";

export const MyTemplates = new RenderingTemplateCollection({
  name: "my-collection",
  title: "My Templates",
  description: "Template collection",
  templates,
});
```

### Registering Collections

All user collections must be added to the matching module resource index, for example
`src/modules/app/resources/tools/index.ts`:

```typescript
import { MyTools } from "./my-collection/index.js";

export const tools = [MyTools];
```

Each resource type has an index file under `src/modules/app/resources/` (`tools/index.ts`,
`skills/index.ts`, etc.) that exports an array of collections. Do not edit
`src/tool-server/app-server-modules.ts`; it is generated from active template modules.

## UI Plugin

The UI has two build modes:

- **App mode** (`build:ui:app`): standalone web application and the default customer-app runtime
- **Library mode** (`build:ui:lib`): compatibility bundle for legacy host-integrated extensions

Studio embeds app mode in a sandboxed iframe. The app owns React and its dependency graph, and an
origin-checked in-memory handshake reuses the active Studio session without putting a token in the
URL. Library mode externalizes React and Vertesia dependencies and should be reserved for extensions
that intentionally share Studio's JavaScript runtime.

Key files:

- `src/ui/plugin.tsx` -- library entry point (exports the plugin component)
- `src/ui/main.tsx` -- standalone entry (wraps in `VertesiaShell` + `AdminApp`)
- `src/ui/shell/App.tsx` -- shared shell runtime using `NestedRouterProvider`
- `src/modules/app/ui/routes.tsx` -- user app route definitions
- `src/modules/content-app/` -- optional content-app module selected with `--module content-app`
- `src/ui/app-ui-entry.tsx` and `src/ui/app-ui-modules.tsx` -- generated module wiring
- `src/ui/index.css` -- Tailwind CSS 4 with shared styles from `@vertesia/ui`

The Vertesia Composite App can show sub-items for your plugin in its sidebar. Configure these in `src/tool-server/ui-nav-items.ts` — it should map routes exposed by active UI modules, commonly `src/modules/app/ui/routes.tsx`, as navigation entries. This file lives in `tool-server/` because the platform discovers UI navigation through the tool server's config endpoint, not from the UI bundle itself.

## Accessibility

The scaffolded plugin targets a **WCAG 2.2 AA baseline** out of the box. `biome.json` takes its accessibility rules from `@vertesia/ui/biome-a11y`, and every production build of the UI runs the same rules (see [Build checks](#build-checks)), so violations break the build before they ship. A few conventions to keep:

- **Prefer `<Button>` over raw `<button>`.** `Button` from `@vertesia/ui/core` provides consistent focus rings, deprecation-safe ARIA forwarding, and disabled state. Use raw `<button type="button">` only inside primitives that spread hook props onto the DOM (e.g. a downshift-style toggle); add a one-line comment explaining why.
- **Icon-only buttons require an accessible name.** Pass `aria-label`. Example: `<Button aria-label="Refresh" onClick={…}><RefreshIcon /></Button>`. The included `InlineFilterButton` follows this pattern. Avoid the deprecated `alt` prop — it is forwarded to `aria-label` for one release with a console warning.
- **Sortable table headers use `<SortableTableHeaderCell>`** from `@vertesia/ui/core`. It renders a real `<button>` inside the `<th>`, sets `aria-sort`, and is keyboard-operable automatically. The bundled `SortableHead` example wraps this primitive.
- **Form controls go through `<FormItem>`.** Use the `helpText` prop for persistent helper text and the `error` prop for validation messages — both auto-wire `aria-describedby` and `aria-invalid` on a single element child. The `description` prop is hover-only (renders as a tooltip on an Info icon) and is _not_ an accessible substitute for `helpText`.
- **Headers and labels matter for screen readers.** Set the page title in the branding configuration, and make sure every input has a `<label htmlFor>` (or use `FormItem`). The shell keeps `lang` and `dir` of `<html>` in step with the language of the app: don't set them yourself.
- **A row that opens something contains a link.** Put a `NavLink` on its main text, as the conversation and document lists do: an `onClick` on the row alone cannot be reached with the keyboard.
- **`AppLayout` provides the page landmarks.** It renders `<main>` around the page and `<nav>` around the sidebar, so a page adds neither. Give each page one `<h1>`.
- **Announce what changes without a page load.** Use `role="alert"` for an error and `role="status"` for progress or a result.

If you need to introduce a pattern the rules flag (a `role="separator"` resize handle, a `<div role="button">` wrapper around a render-prop child, etc.), use a `// biome-ignore lint/a11y/<rule>: <reason>` comment on the line immediately before the JSX element, with a real justification — not a blanket suppression.

## Languages

The template and the SDK screens (sign-in, loading, permissions) are translated into 13 languages: `ar`, `de`, `en`,
`es`, `fr`, `it`, `ja`, `ko`, `pt`, `ru`, `tr`, `zh` and `zh-TW`. A user gets the language they chose, else the one of
their browser, else English. `LanguageSwitcher`, in the sidebar, lets them change it, and Arabic is laid out from right
to left.

- **Choose the languages of your app.** Set `languages: ['en', 'fr']` in `src/modules/app/branding/index.ts`. The app
  then uses no other one, from the loading screen on, and the switcher offers only these. List only the languages you
  translate: with a single one, the switcher disappears.
- **Write text through translation keys.** Add the key to each `src/ui/i18n/locales/<language>.json` you offer, and
  render it with `const { t } = useUITranslation()` from `@vertesia/ui/i18n`. A key missing from a language shows in
  English.
- **Format dates and numbers with `useLocaleFormat()`** from `@vertesia/ui/i18n`, not with a fixed locale or format.
- **Use logical classes** such as `ms-2`, `pe-4`, `start-0` and `text-start`, not `ml-2`, `pr-4`, `left-0` and
  `text-left`, so that the layout follows the direction of the language.
- **Translate the branding copy** with `copy.byLanguage` (see [Application branding](#application-branding)).

- **Give each page a title** with `usePageTitle(t('…'))` from `src/ui/usePageTitle.ts`, which names the browser tab when the app
  has it for itself.

An app that its host opens in a frame switches to the language of the user there once the host sends it, or to the default
of the app when it does not offer that language. An app mounted in the page of its host (library mode) follows the host, which owns the language
and the title of the page: `languages` does not limit it, and a text the app does not have
shows in English. For this mode, fill in `en.json` even when `languages` does not list `en`.

### Build checks

`createAppChecksPlugin`, in `vite.config.ts`, checks the app in each production build, and fails it with the file of
each problem, and the line when it is in the code. The checks come with `@vertesia/ui`, so an upgrade brings the new ones.

| Check         | Fails on                                                                                             | Deliberate exception                                                |
| ------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Accessibility | What the rules of `@vertesia/ui/biome-a11y` find in the code                                         | `// biome-ignore lint/a11y/<rule>: <reason>`                        |
| Text in code  | Text written in a `.tsx` file. It does not find all of it, such as text built in a `.ts` file        | `// i18n-ok: <reason>` above it, or `translate="no"` on the element |
| Translations  | A language without a file, a text or a plural form, an empty text, and a key in `t()` without a text | `// i18n-ok: <reason>` above a value that only looks like a key     |
| Direction     | Classes such as `ml-2`, when the app offers Arabic                                                   | `// rtl-ok: <reason>`                                               |

The checks run on Biome and on the parser of Vite 8 or later: keep `@biomejs/biome` in the `devDependencies`.

An app in one language (`languages: ['en']`) skips the checks of its text. The widgets of skills, under
`src/modules/<module>/resources/`, are left out of them too: they are drawn in a chat, without the texts of the app.

### Browser checks

What only a running page shows is checked by `tests/a11y/accessibility.spec.ts`, in Chromium: the WCAG 2.2 A and AA rules
of axe on the drawn page, contrast included; that Tab reaches each control, shows the focus and does not get trapped; and
that nothing is cut off at a width of 320 pixels.

```bash
PLAYWRIGHT_BASE_URL=<address of the app> {{PM_RUN}} test:a11y
```

- **Add each page of your app** to `PAGES`, with its main heading: a mistyped path would otherwise pass on the "not found" page. For a state of a page, such as an open dialog, open it in a test and call
  `findAccessibilityProblems(page)` there.
- The checks open the app as a new visitor. If it asks for a sign-in at that address, sign in first: see
  [Authentication](https://playwright.dev/docs/auth) in the documentation of Playwright.
- Run it in CI for each change of the UI, or at least daily. `test:e2e` does not include it.
- `findAccessibilityProblems` returns a list of messages, and can be wrong about an unusual page. Leave such a message
  out in the test, with the reason: `problems.filter((problem) => !problem.includes('id="timeline"'))`. In a code editor,
  where Tab indents, the check of Tab ends.
- Automated checks find a part of what the criteria ask for. They do not replace a review of the app, for example of
  whether a text alternative says the right thing.

## API Reference

### `GET /api`

Returns metadata about available tools, skills, interactions, types, and templates.

### `POST /api/tools/<collection>`

Executes a tool.

```bash
curl -k -H "Authorization: Bearer $VERTESIA_JWT" \
  -H "Content-Type: application/json" \
  -X POST "https://localhost:5173/api/tools/examples" \
  -d '{
    "tool_use": {
      "id": "run1",
      "tool_name": "calculator",
      "tool_input": {"expression": "2 + 2"}
    }
  }'
```

### `GET /api/skills/<collection>/<name>`

Returns skill definition and instructions.

### `GET /api/interactions/<collection>/<name>`

Returns interaction definition, prompts, and schemas (requires authorization).

## Deployment

### Authentication environment variables

Use `.env.app.local` for local `dev` runs and app builds, or set the same variables in your
Vercel project's Environment Variables for each deployment environment. No source edits are needed.
Vite embeds `VITE_*` values in the browser bundle; restart the dev server after local changes and
rebuild/redeploy after changing Vercel settings. These are public browser settings, not service-account secrets.

OAuth through central authentication is the default. Local development requires a registered public OAuth client.
To use direct Firebase authentication, contact Vertesia.
Once Firebase is configured, set `VITE_FIREBASE_TENANT_ID` in `.env.app.local` or your build environment
to the tenant ID supplied by Vertesia to use a fixed SSO tenant. This also works when the app gateway
supplies the Firebase credentials. The setting does not enable Firebase by itself. Without it,
sign-in discovers the tenant from the email address. Branding does not select an authentication tenant.
Vertesia must configure it for your deployment and provide the required settings.

The bootstrap CLI asks for your region and writes `VITE_AUTH_SERVER_URL` to `.env.app` alongside
`VITE_VERTESIA_STUDIO_URL`, `VITE_VERTESIA_ZENO_URL`, and `VITE_VERTESIA_STS_URL`.
No manual auth URL setup is needed for a newly generated app. The auth URL selects the regional
central sign-in/logout broker; central authentication remains the default.
Valid gateway-injected runtime authentication configuration takes precedence over build settings,
including the central broker URL (`authUrl`). Without either override, the UI uses
`https://auth.vertesia.io/`. On dev1 the gateway supplies `https://auth.dev1.vertesia.io/`.
For a gateway-hosted Firebase app, explicitly build with `VITE_AUTH_MODE=firebase`; the build tools
record this in the runtime marker. The gateway checks its Firebase credentials and exact-host
allowlist before serving that mode. Merely using an authorized hostname does not enable Firebase.
The existing `VITE_VERTESIA_STUDIO_URL`, `VITE_VERTESIA_ZENO_URL`, and `VITE_VERTESIA_STS_URL`
remain required for the app's API endpoints.

### Your own identity provider (`VITE_AUTH_MODE=federated`)

The app can sign users in with your organization's identity provider (Entra ID, Okta, Auth0, ...), with
your own screens, and use Vertesia with the signed-in user's permissions. The provider's token is exchanged
for a short-lived Vertesia token through an OIDC federation connection, so no Vertesia sign-in page is shown
and no domain needs to be allowed for Firebase. Users must be provisioned in Vertesia through SCIM by your
organization.

1. Create the connection in Settings → Organization → OIDC Federation. Set **App** to this app's name to
   restrict exchanged tokens to it, and choose its subject token type (`id_token` unless your provider issues
   JWT access tokens for an API of yours).
2. Register this app at your provider as a web client with the redirect URI
   `<origin>/api/auth/federation/callback`, and set `APP_OIDC_ISSUER`, `APP_OIDC_CLIENT_ID` and
   `APP_OIDC_CLIENT_SECRET`.
3. Register a confidential Vertesia OAuth client that allows federation token exchange, list it in the
   connection's allowed client IDs, and set `APP_FEDERATION_CLIENT_ID` and `APP_FEDERATION_CLIENT_SECRET`.
4. Set `APP_SESSION_SECRET` to at least 32 random characters.
5. Give the server instances a shared session store. On Vercel, add an Upstash Redis database from the
   Marketplace: the template reads the variables it sets (`KV_REST_API_URL` and `KV_REST_API_TOKEN`, or
   `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`). Elsewhere, set `APP_SESSION_STORE_URL` and
   `APP_SESSION_STORE_TOKEN` to a Redis HTTP API in Upstash's format, or pass your own store to
   `registerFederationRoutes`. A server that runs as a single instance can set `APP_SESSION_STORE=memory`
   instead; in production the sign-in routes answer 500 until one or the other is set.
6. Set `VITE_AUTH_MODE=federated`, `VITE_OIDC_FEDERATION_CONNECTION_ID`, `VITE_VERTESIA_PROJECT_ID` and, when
   it is not `id_token`, `VITE_FEDERATION_SUBJECT_TOKEN_TYPE`.
7. Behind a proxy that ends TLS (`server-node.ts` on Cloud Run, Fly.io or Docker), set `APP_PUBLIC_ORIGIN` to
   the origin users open the app at (`https://app.example.com`). The server receives plain HTTP there, and
   without it the sign-in refuses the page's requests and sends the provider an `http://` redirect URI. Vercel
   and the HTTPS dev server need no setting.

Set the `APP_` variables in the server environment (Vercel's Environment Variables), never with a `VITE_`
prefix, which would publish them in the page. `.env.app.template` lists the optional ones.

The app's server (`src/tool-server/federation.ts`) runs the provider's sign-in (authorization code with
PKCE) and keeps the provider's tokens, encrypted, in the session store; an httpOnly cookie only names the
session, so the page never holds them. The page
asks `POST /api/auth/federation/token` for a Vertesia token; the server accepts only requests from the app's
own origin with a session, renews the provider's token with its refresh token when it is about to expire, and
exchanges it. A provider token taken from elsewhere cannot be exchanged through the app. Vertesia tokens last
five minutes and are renewed as requests need them; tabs renew one at a time, so a provider that rotates refresh
tokens does not sign anyone out. If another tab signs in as a different user, the other tabs reload rather than
act as that user. Only one request, on one server instance, renews a session at a time (a lease in the session
store), so a provider that detects refresh token reuse never revokes the session. A refresh whose outcome is
lost (no answer, or a renewal the store could not save) is never retried with the same refresh token: the user
signs in again once the current token expires. A refresh token your provider refuses as `invalid_grant`
(expired or revoked) is dropped, never sent again, with the same result. Every change is stored only over the
version it read, so a renewal that finishes after a sign-out or a new sign-in changes nothing. Sign-out deletes the session (if the
store is down, the page tries again, then offers to sign out again, ending only the session the user chose),
revokes the refresh token when your provider has a revocation endpoint, then sends the browser through
`/api/auth/federation/end-session` to your provider's sign-out: the ID token hint goes from the server to the
provider in a redirect, never through page JavaScript. If another tab signed in meanwhile, the provider's
session is left alone, since the new sign-in uses it. Your provider's issuer and endpoints, and the session
store, must use HTTPS (plain HTTP is accepted on `localhost` only, for development).

The Vertesia token service limits exchanges per connection and per calling IP address (about 1000 a minute
per connection and address). With the server session, every exchange comes from your server's outgoing
addresses, about one per signed-in tab every four and a half minutes: a large sign-in burst through one
address can be refused for up to a minute.

When the session ends or the exchange is refused, the app shows its own signed-out page with a button that
starts your provider's sign-in, never Vertesia's. A refusal right after a sign-in (a user without access to the
project or the app) is shown as such, without signing in again in a loop.

By default the provider's sign-in starts as soon as there is no session, and a sign-out also goes through the
provider's sign-out when the provider offers one. `VITE_FEDERATION_SIGN_IN=click` waits on the signed-out page
until the user clicks its button instead. With the server exchange, `APP_OIDC_PROVIDER_SIGN_OUT=false` keeps a sign-out in the app: the app's
session ends and its refresh token is revoked when the provider offers revocation (best effort), but the user stays
signed in at the provider, so the next sign-in may not ask for credentials. In browser mode,
`src/ui/federation-provider.ts` decides what a sign-out does at the provider.

For a step-by-step setup with Microsoft Entra ID, see
[the Entra ID guide](https://github.com/vertesia/composableai/blob/main/templates/plugin-template/docs/federation-entra-id.md).

`VITE_FEDERATION_EXCHANGE=browser` signs in and exchanges from the page instead, for an app without a server:
implement `src/ui/federation-provider.ts` with your provider's SDK, and use it only with a connection whose
audience and required claims pin the provider's token to this app, since no client authenticates the
exchange. Federated mode applies to the standalone app only; inside Studio or behind the App Gateway, the
host's session is used. The connection's **App** setting needs a Vertesia region where app binding is enabled.

If the Vertesia CLI marker file `~/.vertesia/dev` exists, the bootstrap region menu also offers
`dev1` and `dev2`. Their API and STS endpoints are set automatically; `dev2` uses the shared central
auth broker. The marker does not enable the bootstrap's separate `--dev` scaffold settings.

### Vercel (serverless)

```bash
npm i -g vercel
vercel --prod
```

The `api/index.js` adapter converts the Hono server to Vercel Functions. Static files are served from `dist/`. See `vercel.json` for routing.

After deploying, update the app manifest:

```bash
vertesia -p "$PROFILE" apps update <appId> --manifest '{
  "name": "my-plugin",
  "title": "My Plugin",
  "ui": {
    "src": "https://your-plugin.vercel.app/app/",
    "isolation": "iframe"
  }
}'
```

### Node.js (Cloud Run, Railway, Docker)

The template includes `src/tool-server/server-node.ts` as a standalone HTTP server entry.
With `VITE_AUTH_MODE=federated`, also set `APP_PUBLIC_ORIGIN` (see the federated sign-in setup above).

```dockerfile
FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --production
COPY . .
RUN npm run build
EXPOSE 3000
CMD ["node", "lib/server-node.js"]
```

## Configuration

### Organization Restriction

Restrict access to specific Vertesia organizations via environment variables (set in `.env.app`, `.env.app.local`, or your deployment platform):

```bash
# Server-side: tool server authorize() middleware returns 403 for unlisted orgs
VERTESIA_ALLOWED_ORGS=org_abc123,org_def456

# Client-side: OrgGate component shows "Access Denied" for unlisted orgs
VITE_VERTESIA_ALLOWED_ORGS=org_abc123,org_def456
```

When unset, all authenticated organizations are allowed.

### Plugin Settings

Define a JSON Schema in `src/tool-server/settings.ts` to declare configurable settings for your plugin. The schema is served through the tool server's config endpoint and the Vertesia platform uses it to render a settings form for project administrators. This lets admins configure plugin behavior (API keys, feature flags, default parameters, etc.) without code changes. The current template ships with an empty schema — add properties as needed.

## Debugging with the Vertesia Platform

To test your local tool server with Vertesia agents (e.g. debug tool execution, inspect skill resolution), expose your dev server via a Cloudflare tunnel:

```bash
# 1. Start the dev server
{{PM_RUN}} dev

# 2. In a separate terminal, create a tunnel
npx cloudflared tunnel --url https://localhost:5173 --no-tls-verify
```

Cloudflare will print a public URL like `https://resorts-built-walnut-typical.trycloudflare.com`. Point your app's endpoint to it using the CLI:

```bash
# 3. Update the app manifest to use the tunnel URL
vertesia -p "$PROFILE" apps update <appId> --manifest '{
  "endpoint": "https://resorts-built-walnut-typical.trycloudflare.com/api/package"
}'
```

The platform will route agent tool calls and skill lookups to your local machine. The `--no-tls-verify` flag is needed because the Vite dev server uses a self-signed certificate.

This lets you set breakpoints, add logging, and iterate on tools/skills while running real agents on the platform. Remember to restore the production endpoint URL when you're done.

## Troubleshooting

**ESM `.js` extensions required**: All tool server imports must use `.js` extensions (`import { x } from "./foo.js"`). Missing extensions cause "Cannot find module" errors.

**Must export from the module resource index**: Creating a collection file without adding it to the appropriate `src/modules/app/resources/<type>/index.ts` array means it won't be served.

**Import hooks are server-build only**: `?skill`, `?skills`, `?prompt`, `?raw`, `?template`, `?templates` only work in tool server code processed by Vertesia build tools. They are not available in UI code compiled by Vite.

**HTTPS required for dev**: `{{PM_RUN}} dev` uses HTTPS via `@vitejs/plugin-basic-ssl`. Use `-k` flag with curl to skip certificate verification.

**TypeScript verification**: Run `npx tsc --noEmit` to check for compilation errors without building.

## License

Apache-2.0

## Application branding

Edit **`src/modules/app/branding/index.ts`** and place assets in that directory. Keep the whole
branding directory when upgrading the template. The SDK supplies the login, authentication-loading,
permission-loading, and first-paint screens; there are no screen implementations to maintain in the template.

Branding reuses the existing sign-in, animated loading-icon, permission-recovery, and pre-React
layouts. Configuration changes assets, theme values, and copy while preserving spacing and controls.
The `loadingIcon` light/dark assets are separate from the sign-in `logo`. Omitted color and font
settings retain the existing theme. Different layouts require explicit screen or boot HTML overrides.

```ts
import { defineAppBranding } from '@vertesia/ui/boot';

export default defineAppBranding({
    name: 'My workspace',
    title: 'My workspace · Sign in',
    logo: { light: './assets/logo.svg', dark: './assets/logo-dark.svg', alt: 'My company' },
    favicon: './assets/favicon.svg',
    loadingIcon: { light: './assets/icon.svg', dark: './assets/icon-dark.svg' },
    font: { family: 'My Font', regular: './assets/regular.woff2', bold: './assets/bold.woff2' },
    colors: {
        light: { background: '#ffffff', foreground: '#18202a', accent: '#b64b00', button: '#18202a', buttonText: '#ffffff' },
        dark: { background: '#18202a', foreground: '#ffffff', accent: '#ff9900' },
    },
    copy: {
        welcome: 'Welcome to your workspace',
        emailPlaceholder: 'you@company.com',
        loading: 'Preparing your workspace…',
        footer: 'Your company',
        byLanguage: { fr: { welcome: 'Bienvenue dans votre espace de travail' } },
    },
});
```

Asset paths are relative to `branding/index.ts`. Local logos, icons, and fonts are embedded as data
URLs by `createAppBrandingPlugin` from `@vertesia/ui/boot/vite`, so the same assets work under gateway
version paths without root-relative requests. Missing assets fail the build. HTTPS URLs and data URLs
are also supported; remote assets keep their normal network dependency. Inline fonts use `font-display: swap`.
Changing local assets refreshes the dev preview; editing the config restarts Vite through its config dependency tracking.

The plugin supplies `virtual:vertesia-branding` to browser code and generates the pre-React loader from
the same data. The shell uses scoped CSS and scoped auth copy; it does not mutate another app's translations.
`accent` is decorative and used for spinners and focus indicators. Set `button` and `buttonText` together
when overriding button colors, and verify contrast in both themes.

`copy.translations` optionally overrides additional `auth.*` and `signup.*` keys from the UI library.
The strings of `copy` apply in every language. Put the wording of one language under `copy.byLanguage`, which takes the
same fields and wins over the common ones.
Unspecified strings retain the selected locale. Preserve interpolation placeholders such as `{{email}}`.

### Fully custom layouts

For layouts that need more than branding, add components beside the branding configuration and export
optional `SignIn`, `Loading`, and `Permissions` replacements from **`branding/screens.ts`**. The fixed
entry-point wiring passes these to `VertesiaShell.authScreens`; supplied components take precedence over
branded defaults. Retain sign-in `children` for the shared tenant-resolution and authentication forms.
Flow transitions alone do not initiate a provider redirect. Keep permission `onAction` recovery reachable.

For an entirely custom first-paint layout, set `boot: { html: './boot.html', styles: './boot.css' }` in the
configuration. These are trusted developer files. Local quoted `src`/`href` attributes on HTML image/source/link tags and
`url(...)` assets in CSS resolve relative to their own files. Keep custom markup outside `#root`, retain
status announcements and reduced-motion behavior, and optionally include initially hidden
`#loading-slow-notice` and `#loading-slow-reload` elements (shown after 10 and 30 seconds).
A button with `data-boot-reload` reloads the page. The shared runtime hides the loader and clears timers
when React first renders.

Firebase mode still signs in through Firebase and exchanges its token with STS; central-auth mode still
uses the central service's page. Branding config does not select an authentication mode or configure
providers. Embedded apps use the host's authentication. Publish the updated `@vertesia/ui` before
using this template, and rebuild existing app artifacts to include branding changes.

The template defaults to the canonical images in `@vertesia/ui/assets/*`; the Vite branding
adapter embeds those package references just like local assets. No copied Vertesia images are needed
in `public/`. Set `favicon` explicitly in the branding configuration; it is independent of `loadingIcon`.

### App theme and component spinners

Branding configuration controls the shared authentication and boot presentation. For the overall app
and admin UI, override semantic CSS variables in `src/ui/index.css` (light and dark themes). Keep
layout styling in app components and reuse the shared UI stylesheet.

`loadingIcon` controls boot/auth loaders; it does not replace every inline `Spinner`. To customize
those too, wrap the relevant application tree with `SpinnerIconProvider` from `@vertesia/ui/core`.
Its `value` is a React component accepting `SpinnerIconProps`; apply its `className` to preserve the
resolved size and caller styles. Give custom artwork an accessible label and respect reduced motion.
Omitting the provider keeps the standard inline SVG spinner.

Template branding is selected at build time: rebuild and republish the app after changing it.
It does not automatically inherit a host deployment's brand setting. A central sign-in service owns
its own branding; an embedded app uses the host's authentication flow.

Loading-logo motion is configurable in `loadingIcon`, for both pre-React boot and authentication loading:

```ts
loadingIcon: {
    light: './assets/icon.svg',
    animation: 'my-app-dim 2s ease-in-out infinite',
    keyframes: '@keyframes my-app-dim { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }',
},
```

`animation` accepts a CSS animation shorthand; `keyframes` contains optional trusted app-authored CSS
and is embedded before first paint. Use app-specific keyframe names to avoid collisions.
Set `animation: 'none'` for a static logo. Omitting it preserves the default spin/pulse treatment;
a custom animation replaces both. Reduced-motion preferences disable loading-logo animation.
This changes logo motion only; permission/recovery layout and explicitly overridden screens remain app-controlled.

### Auth screen previews

In `pnpm dev`, open `/?__vertesia_auth=email`. The corner selector links to all shared login,
redirect-pending, loading, and recovery states. Direct links use these values:

- Before redirect: `email`, `providers`, `tenant`, `returning`, `pending`, `blocked`.
- After redirect: `loading`, `signup`, `restricted`, `scope-project`, `scope-account`, `no-account`,
  `credentials`, `service`, `auth-error`.
- Permissions: `permissions`, `permission-retry`, `permission-error`, `permission-denied`,
  `permission-session-expired`.

`/?__vertesia_boot=slow` keeps the real pre-React loader visible through its slow/reload timers.
Append `&__vertesia_boot_theme=light` or `dark` to select a theme. These are visual fixtures,
not an authentication round-trip test: built-in preview forms are inert and no session provider is mounted.
Branding and optional screen overrides are reused. Custom overrides should also avoid effects in preview.
The template enables previews only in Vite development; production ignores these selectors.

Other hosts can share the same fixtures using `mountAuthScreenPreview(container, screen, branding?, screens?)`
from `@vertesia/ui/shell`, invoked from an `import.meta.env.DEV` branch before mounting their auth providers.

### Default development account and project

Set these public workspace IDs in `.env.app.local` and restart `pnpm dev`:

```ini
VITE_VERTESIA_ACCOUNT_ID=your-account-id
VITE_VERTESIA_PROJECT_ID=your-project-id
```

`vertesia profiles show <profile> | jq -r '.account, .project'` prints the account and project of a CLI
profile, and `vertesia -p <profile> projects` lists the projects you can use with their IDs.

They also work as build defaults on Vercel. These are Vertesia workspace IDs;
`VITE_FIREBASE_PROJECT_ID` identifies the Firebase authentication project instead.
Explicit `?a=...&p=...` URL selections take precedence over this entire configured pair.
Without a URL selection, configured IDs take precedence over the last workspace stored in the browser.
A project-only default does not inherit an unrelated stored account. An account-only default can
restore the last project for that account. These settings select a workspace; they do not grant access.

### Standalone authentication

| Hosting                         | Default authentication                          | Client configuration                                                   |
| ------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------- |
| App gateway subdomain           | Gateway-owned OAuth and HttpOnly cookie session | Gateway publishes the app metadata from its manifest                   |
| Vercel / independent HTTPS host | Browser authorization code + PKCE               | Public metadata document, or an explicitly registered public client ID |
| Developer localhost             | Browser authorization code + PKCE               | The app's client ID, with localhost sign-in allowed                    |
| Embedded in Studio              | Host-provided app-scoped token                  | Host authentication takes precedence                                   |

#### Local development

An app whose `.env.app` has a `VITE_OAUTH_CLIENT_ID` that starts with `vts_`, as Vertesia's App Builder writes for new
apps, needs no setup: a clone signs in with `{{PM_RUN}} dev`. You need access to the installed app, in the environment
that `.env.app` names. Serve it over HTTPS, the default: the app's client accepts `https://localhost/` on any port, not
`http` or `127.0.0.1`. Behind the App Gateway and inside Studio the app ignores this ID. To host the app elsewhere, add
that address to the app's callbacks first. Without an ID in `.env.app`, use the command below; an app made from a
template older than 1.6 does not read the ID, so upgrade it first.

For any other app that signs in with Vertesia OAuth, or to use another environment, run `vertesia apps local link` in
the project folder (see [Prerequisites](#prerequisites)), then restart `{{PM_RUN}} dev`. A project made with
`vertesia apps local init` is linked already.
`vertesia apps callbacks list my-plugin` shows the app's callbacks and, if you hold `app:manage` in the account that
publishes it, its client ID.

Without the CLI, the app's publisher opens **Edit Manifest** on the app in Vertesia and turns on **Allow localhost
sign-in**: it registers `https://localhost/`, which the token service accepts on any port. After saving, open the dialog
again: it shows the client ID under **Web application sign-in**. Install the app in the project you develop against, set
that client ID in `.env.app.local` and restart `{{PM_RUN}} dev`.

```dotenv
VITE_OAUTH_CLIENT_ID=vts_your_app_client_id
# Optional: development defaults to https://localhost:<port>/.
# VITE_OAUTH_REDIRECT_URI=https://localhost:5173/
# Optional: otherwise the client's registered scopes, from the app's permissions, apply.
# VITE_OAUTH_SCOPES=openid profile account:member content:read offline_access
```

`VITE_APP_NAME` must be the name of the app this client belongs to. The token service grants the signed-in
user the client's app alone, and the page looks for `VITE_APP_NAME` among the apps it was granted: with
another app's client, sign-in succeeds and the app shows **Access Denied** with no project to choose from.

A public client that an account admin registers in **Apps Accessing Vertesia** also works. Use
authorization code + PKCE and `token_endpoint_auth_method=none`, allow the app's permissions and set them
as the client's **default scopes** too: the app asks for its client's default scopes, and a client
registered with none signs people in with no project data access. Enable the refresh-token grant and
`offline_access` when the app requests session renewal. A client ID is public configuration; no client
secret belongs in a `VITE_*` variable.

For a client registered by hand, register the callback with it. The template's default Vite server uses HTTPS. If running
with `DEV_MODE=1`, use `http://localhost:5173/` (or `http://localhost/` on the app's own client) instead; HTTP is allowed for bare loopback callbacks.
Match the scheme, hostname and path. Token Server permits varying ports for loopback callbacks,
but the browser's configured callback must still match the app's actual origin. Development defaults
to `/`; built apps default to `/app`. Set an explicit callback when serving a different mount.

Local apps without a client ID show a setup error instead of falling back to the legacy fragment-token
broker flow. A deployed Token Server cannot fetch a metadata document from your device's localhost.
Gateway sessions, host-provided iframe tokens and configured development tokens retain precedence.
Explicit `VITE_AUTH_MODE=firebase` deployments retain their configured Firebase sign-in.

#### Independently hosted apps

Declare the standalone authentication mode in `.env.app` or your deployment environment:

```dotenv
VITE_AUTH_MODE=central
# Or VITE_AUTH_MODE=firebase with all five VITE_FIREBASE_* settings.
```

For OAuth (`central`), declare exact callback URLs in the Vertesia app manifest:

```json
{ "oauth_client": { "redirect_uris": ["https://your-app.vercel.app/app"] } }
```

Install the app normally. Vertesia creates or reuses the account's public OAuth client automatically.
For an already installed app, saving this declaration initializes its client in the current project.
Copy the client ID displayed in the installed app's settings to `VITE_OAUTH_CLIENT_ID` in Vercel and rebuild.
The installation enables that client;
STS offers only projects where the app is installed and the user has UI access. The app's
`oauth_scopes` declares its permissions; API permissions also require `account:member`.

OAuth builds without a client ID show a configuration error instead of choosing CIMD automatically.
Use a stable production or branch URL for callbacks; arbitrary Vercel version URLs need their own
exact registered callbacks. There is no client secret: standalone OAuth uses authorization code + PKCE.

Firebase (`VITE_AUTH_MODE=firebase`) remains supported on Vercel and other independent hosts.
It uses the configured Firebase project and does not require an OAuth client registration.
Gateway and embedded sessions retain precedence over standalone build configuration.

The public metadata endpoint `api/oauth-client.ts` remains available for explicitly configured CIMD
clients: use its full HTTPS URL as `VITE_OAUTH_CLIENT_ID` to opt in. It is never selected automatically.
It requests sign-in and session renewal only (`openid profile offline_access`); set `APP_OAUTH_SCOPES`
to request project permissions, and declare `account:member` with them.

Vercel builds use `/app/` asset URLs to match `dist/app/`. Gateway builds set `VITE_RELATIVE_BASE=1`
to emit relative URLs; the gateway injects the versioned mount through `<base href>`. That explicit
relative-base setting takes precedence over Vercel's build environment.

Gateway-hosted builds use the gateway's CIMD and HttpOnly cookie session instead. The SDK
loads user information and calls the platform APIs through same-origin gateway routes; it
does not read the gateway's access or refresh token. Embedded apps retain host-provided auth.
Existing applications must upgrade their SDK, adopt the standalone template auth configuration,
and rebuild to receive these changes.

After installing the app with its manifest callbacks, set these Vercel build environment variables and redeploy:

```dotenv
VITE_OAUTH_CLIENT_ID=vts_your_registered_client_id
VITE_OAUTH_REDIRECT_URI=https://my-app.vercel.app/app
# Optional: otherwise the client's registered scopes apply.
# VITE_OAUTH_SCOPES=openid profile account:member content:read offline_access
```

Register the callback and allow the requested scopes on that client. A non-URL client ID avoids
fetching the deployment's CIMD; the metadata route may remain installed. Other hosting providers
need equivalent SPA routing for the callback and, when using CIMD, a public JSON metadata endpoint.
Use separate development and production clients. Register preview deployment callbacks individually;
wildcard callback URLs are rejected. The authorization server decides whether to show
consent; a client ID alone does not grant permission to skip it. Trusted first-party client IDs
or CIMDs with a valid operator-issued attestation can use the server's existing no-consent flow.

For an operator-attested CIMD, set `APP_OAUTH_SOFTWARE_STATEMENT` to the signed statement
issued for this exact metadata URL and STS. The app republishes it unchanged; it never signs or
self-declares trust. Expired or invalid attestations are handled by the authorization server.

### Iframe permissions

Declare `oauth_scopes` in the app manifest when embedding the app in a host that supports app-scoped sessions, for example `"oauth_scopes": ["content:read"]`. This is a request, not a grant: the host issues a short-lived token limited to the installed app, current project, declared scopes, and the user's permissions. It does not include a refresh token. Request a new token through the iframe authentication protocol before expiry. Hosts may temporarily enable legacy authentication for manifests without this field; migrate manifests before that compatibility option is disabled.

### App permissions

The app's permissions are declared once, as `oauth_scopes` on its app record in Vertesia, not in its code.
Without them the app gets sign-in and session renewal only (`openid`, `profile`, `offline_access`), with no
project data access. Users still approve access, and tokens remain limited to their own permissions in the
selected project.

Gateway deployments and registered clients follow the record: change the permissions there, and the next
sign-in uses them without a rebuild. A standalone CIMD deployment declares its own scopes in
`APP_OAUTH_SCOPES`; set `VITE_OAUTH_SCOPES` to the same value if used.
