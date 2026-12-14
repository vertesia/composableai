# Signing in with Microsoft Entra ID

This guide sets up federated sign-in (`VITE_AUTH_MODE=federated`) with Microsoft Entra ID, for local
development first. Users sign in on Microsoft's page; the app's server exchanges their Entra ID token for a
short-lived Vertesia token through an OIDC federation connection. The README's
"Your own identity provider" section explains how the flow works.

## Prerequisites

- **Users provisioned through SCIM.** The exchange only accepts users your Vertesia organization provisioned
  through SCIM, whose `externalId` is the user's Entra object ID (the `oid` claim). Entra's default SCIM
  mapping sends `mailNickname` as `externalId`: map `objectId` instead, and check the stored `externalId` after
  provisioning, since remapping does not always update users provisioned earlier. A user who signed up with
  "Sign in with Microsoft" is not matched, even with the same email.
- **Access to the project and the app.** Each user needs a role on the project (consumer or more) and, once
  the app is installed, the `app_member` role on its installation.
- **An administrator of the Vertesia organization**, to create the connection in Studio. The CLI's
  usual sign-in is a delegated credential, which federation management refuses
  (`Delegated clients cannot manage federation`), so this guide uses Studio.
- **Access to the Entra tenant** with the right to create app registrations.

## 1. Register the app in Entra

In the Azure portal, under Microsoft Entra ID → App registrations:

1. **New registration**, with "Accounts in this organizational directory only" (single tenant).
2. Under **Authentication**, add the **Web** platform (not "Single-page application") with two redirect URIs:
    - `https://localhost:5173/api/auth/federation/callback`, for the sign-in;
    - `https://localhost:5173/app/`, for the return after a sign-out at Microsoft.
3. Under **Certificates & secrets**, create a client secret and copy its **Value** (not its ID).
4. Note the **Directory (tenant) ID** and the **Application (client) ID** from the Overview page.

The redirect URIs must be on the Web platform. The app's server redeems the sign-in code with the client
secret, and Entra refuses that for a single-page application's redirect URI (`AADSTS9002327`).

Entra ignores the port of a `localhost` redirect URI, so the sign-in still works if Vite moves to another port
because 5173 is taken. For a deployed app, add the same two paths on its origin, which Entra matches exactly.

Then set in `.env.app.local`, which is not committed:

```bash
VITE_AUTH_MODE=federated
APP_OIDC_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0
APP_OIDC_CLIENT_ID=<client id>
APP_OIDC_CLIENT_SECRET=<client secret value>
APP_SESSION_SECRET=<at least 32 random characters, for example from openssl rand -base64 48>
APP_SESSION_STORE=memory
```

Remove `VITE_VERTESIA_AUTH_TOKEN` from the env files and your shell if it is set: in development the app signs in with
that token first and never reaches the federated sign-in.

`APP_SESSION_STORE=memory` is for a single local server; the README lists the shared stores for a deployment.

## 2. Create the OIDC federation connection

In Studio, open the organization the users belong to, then Settings → Organization → OIDC Federation →
Create. Give the connection a name and turn on **Enabled**: a new connection starts disabled, and a disabled
connection refuses every sign-in.

| Field              | Value                                                                   |
| ------------------ | ----------------------------------------------------------------------- |
| Issuer             | `https://login.microsoftonline.com/<tenant-id>/v2.0`                    |
| Allowed audiences  | the app registration's client ID                                        |
| Algorithms         | `RS256`                                                                 |
| Subject token type | ID token, under **Advanced settings** (the default is JWT access token) |
| External ID claim  | `oid`                                                                   |
| Required claims    | `{"tid": "<tenant-id>"}`                                                |
| Projects           | turn off **All projects** and select the app's project                  |
| App                | empty for now; see below                                                |
| Client IDs         | empty, unless you add the confidential client described in the README   |
| Max token TTL      | 300 (whole seconds, from 30 to 300)                                     |

**App** limits which app the exchanged tokens can access; it does not narrow the user's Vertesia API permissions in the
project, which **Restrict Vertesia permissions** controls. Set it to the app's name once the app is installed in the
organization (step 4), and only where your Vertesia region supports app binding: elsewhere saving the connection fails.
Left empty, tokens from this connection can be used with any app of the selected projects.

Use the tenant-specific issuer, never `common` or `organizations`: the issuer is matched exactly, so one
connection serves one Entra tenant.

Set the connection's ID and the project's ID in `.env.app.local`:

```bash
VITE_OIDC_FEDERATION_CONNECTION_ID=<connection id>
VITE_VERTESIA_PROJECT_ID=<project id>
```

The connection, the project and the users must all belong to the same Vertesia organization, in the
environment the app's `VITE_VERTESIA_*` URLs point at.

## 3. Optional: sign-in and sign-out behaviour

| Setting                      | Default                                                  | Alternative                                                                                                               |
| ---------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `VITE_FEDERATION_SIGN_IN`    | `auto`: goes to Microsoft as soon as there is no session | `click`: shows the signed-out page and waits for its sign-in button                                                       |
| `APP_OIDC_PROVIDER_SIGN_OUT` | `true`: sign-out also goes through Microsoft's sign-out  | `false`: sign-out stays in the app; the user stays signed in to Microsoft, so the next sign-in may not ask for a password |

Microsoft's sign-out asks "Which account do you want to sign out of?" when the browser holds several
Microsoft accounts, then returns to `/app/`.

With `APP_OIDC_PROVIDER_SIGN_OUT=false` alone, a reload after the sign-out starts Microsoft's sign-in again, and
while the user's Microsoft session is alive it signs them back in without a prompt. Set
`VITE_FEDERATION_SIGN_IN=click` too, so the app stays signed out until someone clicks its sign-in button.

## 4. Register and install the app

The standalone `/app` page checks that the signed-in user may use an app of this name in the project. A project created
with `vertesia apps local init` already has its app registered and installed in the project the profile had then: if
that is the project chosen in step 2, skip to granting access below; if the app exists but is not installed there, run
`vertesia apps install <app id>` in that project. Otherwise register and install it, for example with the CLI signed in
to the organization and project:

```bash
vertesia apps create --install -f manifest.json
```

with a manifest such as:

```json
{
    "name": "<VITE_APP_NAME>",
    "title": "My App",
    "description": "Signs in with Microsoft Entra ID",
    "publisher": "<your organization>",
    "visibility": "private",
    "status": "beta",
    "capabilities": ["ui", "tools", "interactions"],
    "endpoint": ""
}
```

Then give each user `app_member` on the installation: in Studio, **Manage Permissions** on the installed app, or
with the CLI. `vertesia apps create --install` and `vertesia apps install` print the installation ID: keep it. For an
app installed earlier, `vertesia apps get-installation <app name>` shows it as `id`, but only to someone who already has
access to the app; otherwise use **Manage Permissions** in Studio.

```bash
vertesia iam create --principal <user id> --principal-type user \
    --resource <installation id> --resource-type application --role app_member
```

The CLI commands act on the profile's current project: switch it first with `vertesia projects use <project id>`.
The global `-p` option is `--profile`, not a project.

## 5. Run it

```bash
pnpm dev
```

Open `/app/` on the address Vite prints, usually `https://localhost:5173/app/` (the page at `/` is the tool
server's developer overview).

## Troubleshooting

| What you see                                                     | Why                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `401` on `POST /api/auth/federation/token` with `login_required` | Normal while signed out: the page asks its server whether a session exists, and the browser logs the answer in red.                                                                                                                                                                                                                    |
| `AADSTS50011` (redirect URI mismatch)                            | The full redirect URI (`<origin>/api/auth/federation/callback`) is not registered as a Web redirect URI; on `localhost` the port does not matter.                                                                                                                                                                                      |
| `AADSTS9002327`                                                  | The redirect URI is on the single-page application platform. Move it to Web.                                                                                                                                                                                                                                                           |
| "not accepted" after Microsoft's page                            | The token service refused the exchange and gives the same answer for every cause. Check the connection (enabled, issuer, audience = client ID, `tid`, project) and that a SCIM user with `externalId` = the user's `oid` exists and has a role on the project. With **App** set, the user also needs `app_member` on its installation. |
| Access denied on `/app/`                                         | The sign-in worked, but the app isn't installed in the project or the user lacks `app_member`.                                                                                                                                                                                                                                         |
| "Starting auth flow" logged twice                                | React StrictMode runs effects twice in development.                                                                                                                                                                                                                                                                                    |
