# @vertesia/client

Official TypeScript/JavaScript client for the Vertesia API. Works in both Node.js and browser environments.

## Installation

```bash
npm install @vertesia/client
# or
pnpm add @vertesia/client
```

## Usage

### Basic Setup

```typescript
import { VertesiaClient } from "@vertesia/client";

// Using an API key
const client = new VertesiaClient({
  site: "api.us1.vertesia.io",
    // API key for authentication
  apikey: "sk-your-api-key",
});
```

### First Calls

Search the documents of the project behind your API key:

```typescript
const { total, hits } = await client.query.dsl({
  query: { match: { text: "termination" } },
  size: 10,
});
console.log(total, hits);
```

Start an agent run and print its messages until it finishes. `sys:GeneralAgent` exists in every project:

```typescript
const run = await client.store.agents.start({
  interaction: "sys:GeneralAgent",
  data: { user_prompt: "List the documents in this project." },
});
await client.store.agents.streamMessages(run.id, ({ type, message }) => {
  console.log(type, message);
});
```

### Configuration Options

```typescript
const client = new VertesiaClient({
  // The Vertesia site to connect to
  site: "api.us1.vertesia.io", // or "api-preview.us1.vertesia.io", "api.eu1.vertesia.io", "api-preview.eu1.vertesia.io"

  // Or use custom URLs
  serverUrl: "https://custom-api.example.com",
  storeUrl: "https://custom-store.example.com",

  // API key for authentication
  apikey: "sk-your-api-key",

  // Optional session tags
  sessionTags: ["tag1", "tag2"],

  // Optional default per-request HTTP timeout in milliseconds. Applies to every request
  // made by the client (studio API + content store). Omit for no timeout; pass `false`
  // or `0` to explicitly disable it. See "Request Timeouts" below.
  timeout: 60_000,
});
```

### Request Timeouts

By default the client applies no HTTP request timeout. Set a default for every request via the
`timeout` constructor option (or `client.withTimeout(ms)` at runtime); it propagates to both the
studio API and the content store, and to all of their sub-topics. The timeout is implemented with
a browser-standard `AbortSignal`, so it behaves the same in the browser and in Node:

```typescript
// A 60s default for every request on this client.
const client = new VertesiaClient({ site: "api.us1.vertesia.io", apikey: "sk-***", timeout: 60_000 });

// Change (or disable) it later.
client.withTimeout(30_000);
client.withTimeout(false); // no timeout
```

**Interaction execution is exempt from a short default.** A synchronous (non-streaming) interaction
execution blocks on the server until the model finishes — and the LLM (e.g. image generation) can
legitimately take minutes — so `client.interactions.execute(...)` / `executeByName(...)` use their
own long per-request timeout (30 minutes by default, overridable via the
`VERTESIA_INTERACTION_TIMEOUT_MS` env var), which overrides any shorter client default. Streaming
executions return immediately and stream over a separate channel, so they are never given a
total-request timeout.

### Available APIs

The client provides access to several API endpoints:

```typescript
// Projects
const projects = await client.projects.list();

// Interactions
const interaction = await client.interactions.retrieve("interaction-id");

// Prompts
const prompts = await client.prompts.list();

// Runs
const runs = await client.runs.list({ limit: 10 });

// Store (Objects, Collections, Query, Files, Types)
const objects = await client.objects.list();
const collections = await client.collections.list();
const queryResult = await client.query.dsl({ query: { match_all: {} }, size: 10 });
const files = await client.files.list("reports/"); // path prefix
const types = await client.types.list();

// And more: accounts, apikeys, analytics, training, users, iam, refs, commands, apps
```

### Managed App Runtime Settings

On servers that support per-app runtime settings, use the dedicated settings API:

```typescript
const runtime = await client.apps.getRuntimeSettings(appId);
console.log(runtime.bundle_limits); // min_bytes, max_bytes, default_bytes, effective_bytes

// Request a 16 MiB allowance, if the deployment permits it.
await client.apps.updateRuntimeSettings(appId, { max_bundle_bytes: 16 * 1024 * 1024 });

// Remove the override and inherit the deployment default again.
await client.apps.updateRuntimeSettings(appId, { max_bundle_bytes: null });
```

These methods use `GET` and `PUT /api/v1/apps/{appId}/runtime-settings`. The response separates
stored overrides (`settings`) from the deployment policy and effective allowance (`bundle_limits`).
Omitting a field in an update preserves it; sending `null` removes its override.

Updates require `app:manage` in the app's development project. The configured allowance must be an
integer byte count between 4 MiB and 32 MiB, and must not exceed the deployment's `max_bytes`.
The allowance measures the final minified, uncompressed server JavaScript entry file; it does not
change request/response body limits or worker memory. If the deployment maximum is lowered below a
stored override, `effective_bytes` reflects the lower enforced allowance.

Runtime settings belong to the managed app, outside its manifest and version artifacts. Publishing
or promoting a version preserves them. This SDK adds the contract and client methods; the server
must implement the endpoint before they can be used. Older servers return their normal HTTP error;
the client does not fall back to a manifest update or silently ignore the setting.

### Uploading Files

In browser environments, you can upload files directly using the `File` object:

```typescript
const file = new File([content], "document.pdf", { type: "application/pdf" });
const fileId = await client.files.uploadFile(file);
```

In Node.js, use `NodeStreamSource` from the `/node` subpath to upload from streams:

```typescript
import { NodeStreamSource } from "@vertesia/client/node";
import { createReadStream } from "fs";

// Upload a file from disk
const stream = createReadStream("/path/to/file.pdf");
const source = new NodeStreamSource(stream, "document.pdf", "application/pdf");
const fileId = await client.files.uploadFile(source);
```

You can also use `StreamSource` directly with web `ReadableStream`:

```typescript
import { StreamSource } from "@vertesia/client";

const webStream = /* your ReadableStream */;
const source = new StreamSource(webStream, "filename.txt", "text/plain");
const fileId = await client.files.uploadFile(source);
```

## API Reference

For detailed API documentation, visit [docs.vertesiahq.com](https://docs.vertesiahq.com).

## License

Apache-2.0
