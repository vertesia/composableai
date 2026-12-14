---
name: vertesia-sandbox-testing
description: Tests a service app's tool-server code the way Vertesia hosts it, in workerd, before publishing. Use after adding or changing anything under src/tool-server or src/modules/*/resources (tools, routes, skills, activities), before calling such a feature done, and whenever code works locally on Node but may fail once published (Node built-ins, WebAssembly, in-memory state, background work, localhost calls, native binaries).
---

# Testing in the Vertesia sandbox

Applies to apps with the `service` module (the project has a `build:sandbox` script). A version published with
target `service` does not run on Node. Vertesia runs `src/tool-server/server.ts`,
bundled as `lib/server-sandbox.js`, in workerd, with **a fresh process for every request**. `npm run dev` and
`server-node.ts` run on Node, so they hide every difference below. A feature is not done until it passes here.

## The loop

1. Build and smoke-test the bundle:

    ```bash
    npm run test:sandbox
    ```

    It runs `build:sandbox`, starts the bundle in workerd with the hosted settings and fetches
    `/api/package`. A build error means an import the sandbox cannot resolve; a check failure means the bundle
    does not load (top-level code that needs Node, a missing module, a code-generation call at import time).

2. Exercise what you changed against the sandbox server:

    ```bash
    VERTESIA_TOKEN="$(vertesia auth token)" \
    VERTESIA_SERVER_URL=<studio_server_url> VERTESIA_STORE_URL=<zeno_server_url> \
    npm run serve:sandbox
    ```

    The two URLs are in `vertesia profiles show <profile>`; agent runs already export all three variables. Set
    `VERTESIA_APP_VERSION=<version id>` to resolve app-owned types and interactions against an unpromoted candidate,
    as the hosted runtime does for the version it runs.
    It serves `http://localhost:8788` (`PORT` to change it). Without a token, requests are anonymous and tool
    calls answer `401 Missing sandbox host session`.

    Call a tool the way an agent does:

    ```bash
    curl -s -X POST localhost:8788/api/tools -H 'content-type: application/json' \
      -d '{"tool_use":{"id":"t1","tool_name":"<tool>","tool_input":{...}}}'
    ```

    Call app routes (`/api/...`) with `curl` too, or point the Playwright API tests at `http://localhost:8788`. As when
    hosted, the app never sees the request's `Authorization` or `Cookie` headers: identity comes from the session.
    Each request prints one line: status, duration, peak memory and outbound calls, plus the reason when the
    harness killed it or refused an outbound call. The guest's `console` output is shown (it is not when hosted).

3. Repeat every call that depends on an earlier one (create then read, start then poll). The second request runs
   in a new process, as it will when hosted: if it fails here, the feature keeps state in memory.

## What fails here and how to fix it

| Symptom                                                       | Cause                                                                                                               | Fix                                                                                                                 |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Second request lost what the first stored; a job "disappears" | Module-level variables, caches, sessions or queues                                                                  | Store state in objects or files with `context.getClient()`; pass ids between calls                                  |
| Work started after the response never finishes                | `setTimeout`, un-awaited promises, background loops                                                                 | Finish before responding, or move long work to an agent, process or self-hosted service                             |
| `Wasm code generation disallowed by embedder`                 | WebAssembly compiled from bytes (`WebAssembly.compile`, `instantiate(bytes)`, loaders that fetch or inline `.wasm`) | `import mod from './x.wasm'` and `WebAssembly.instantiate(mod, imports)`; point the library's loader at that module |
| `ERR_METHOD_NOT_IMPLEMENTED`, `No such module "node:..."`     | `child_process`, worker threads, `vm`, native addons, or a Node module workerd lacks                                | Use a Web API or pure-JS package; run binaries (ImageMagick, ffmpeg) on a self-hosted service                       |
| Outbound call answers `502`, log says `private address`       | `fetch` to `localhost`, a LAN or a metadata address                                                                 | Call public hosts only; a service you run locally must be reachable publicly once hosted                            |
| `502`, log says `Platform calls need ...`                     | No `VERTESIA_TOKEN` or URLs for `context.getClient()`                                                               | Set the three variables from step 2                                                                                 |
| `504 deadline exceeded`                                       | Request longer than 240 s (`SANDBOX_TIMEOUT_MS` to try a shorter deadline)                                          | Split the work or make it asynchronous                                                                              |
| `memory threshold exceeded (512 MiB)`                         | Large buffers or documents held in memory                                                                           | Stream, page, or use `context.scratch` (128 MiB and 1,024 entries per request)                                      |
| `EvalError` / `Code generation from strings disallowed`       | `eval`, `new Function`, template engines that compile strings                                                       | Precompiled templates or explicit parsing                                                                           |
| Works, then `Outbound call limit exceeded`                    | More than 1,024 outbound calls in one request                                                                       | Batch calls (`objects/find`), fewer round trips                                                                     |

At most two outbound calls run at once; more parallel `fetch` calls wait their turn: measure the duration here.

## What this harness does not check

- The hosted limits can differ per deployment; the harness uses the defaults above.
- Publishing also checks the bundle against the target runtime and refuses features it does not support yet.
- App front ends call the platform through a narrower browser bridge than tools do; test the UI through the
  deployed app or Playwright against a published version.
- It is a development harness, not a security boundary.

Reference for the runtime contract: the "Vertesia-Hosted Service Runtime" section of `AGENTS.md` and
`docs/migrate-from-1.5.md`, section "AppGen apps hosted by Vertesia".
