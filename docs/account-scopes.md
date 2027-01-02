# Account switching and local import

Manual switching defaults to Antigravity App and the initialized native agy CLI
session together. Both clients can use the same OS credential store. Existing
long-running agy commands can retain an old session; start a new command after
switching. For Antigravity IDE before 2.6, IDE switching updates only the IDE
databases and device data, closes and reopens only a running IDE, and keeps App/CLI
and plugin credentials untouched.

Antigravity IDE 2.6 and later sign in through the same credential as the App and
agy: its built-in extension runs the shared App-data Hub, and the IDE databases no
longer select the account. When the discovered IDE reports `ideVersion` 2.6.0 or
later in `resources/app/product.json`, App/CLI and IDE switching become the same
operation. Either target writes the shared credential, closes and reopens a running
App and IDE, and records the account for both App/CLI and IDE. The IDE's own Hub is
not relaunched by Switch; the reopened IDE starts a new one. Independent App and IDE
accounts are no longer possible on one system user with these versions. An
undetected IDE or unreadable version keeps the independent behavior above.

On macOS, manual switching also stops an independently running, verified App-data
Hub before writing credentials and restarts it before reopening the App. Otherwise
that process can retain the previous session after the window closes. Unverifiable
Hub ownership or a failed close blocks the write. This does not establish live
switching acceptance on every Antigravity version or platform.

Antigravity 2.40+ stores new sign-ins in a Unified Google Session slot. While
`~/.gemini/antigravity-unified-session` exists, the App and CLI read
`gemini:antigravity-unified` instead of the legacy `gemini:antigravity` slot.
New OAuth logins default to the built-in `antigravity_unified` client, which
uses the same PKCE flow and fixed `https://antigravity.google/oauth-callback`
redirect as `agy login --no-browser`. That page displays the raw authorization
code, so paste the displayed code or the complete callback URL to finish.
Accounts saved with that client write the Unified slot and keep the marker, and
their quota refresh reads grouped limits from the AICode
`remote:getUserQuotaSummary` endpoint and plan name from `fetchLicenses`. Accounts saved with the classic
client still write the legacy slot, clear the marker and remove any stale
Unified credential; their quota and plan still come from the Cloud Code
endpoints. Each account keeps the OAuth
client key it was created with, so existing accounts and imports keep their
flow; `ANTIGRAVITY_OAUTH_CLIENT_KEY=antigravity_enterprise` keeps new logins on
the classic client.

The account page and native menu switch App and CLI together without a client
selector. Explicit IDE switching remains available through the management CLI
and smart-switch policy. Selections are recorded separately; a saved selection
does not prove a client's live identity.
`agy-switch switch ID --target app|ide` uses the same service.
`agy-switch current --target app|ide --json` reads the selected client's saved
record without accessing live credentials.

New automatic-switch policies default to App/CLI. Existing explicit global
policies retain their scope; choose App/CLI or IDE in smart-switch settings to
isolate them. With IDE 2.6 or later, App/CLI and IDE policies both verify and
write the shared credential and close and reopen a running IDE. The scheduler validates the selected client's credentials before
closing or switching it.

Local import scans App, CLI, IDE and supported plugin sources independently.
IDE discovery includes space, hyphen and underscore directory names and running
or configured portable installations. The custom database picker covers other
user-data directories. Discovery reads SQLite without changing the client data.

App startup arguments use `antigravity_args`; IDE arguments use the separate
`antigravity_ide_args` setting. Discovery preserves case in running-process paths
and reads each client's `--user-data-dir` independently. Independent switching
rejects a shared database before closing either client; configure separate data
directories if both clients explicitly use the same one.

Import validates each source through Google before saving it and reports failed,
missing and duplicate sources. A failed source does not prevent a later source
from importing the same token. App keyring credentials are never used as a fallback
for an IDE database. Expired credentials or unavailable networks remain visible
in the import results instead of being silently skipped.

Exporting asks for confirmation first, because the JSON file holds refresh tokens in
plain text. See the [security policy](../SECURITY.md) for how saved credentials are
stored.

After a partial token/JSON import, the dialog stays open for reviewing the result.
Cancel or Confirm closes it without repeating successful imports.

Account plan filters and list/card badges use the same classification. Missing,
null or blank subscription tiers appear as Unknown instead of Free, and the Unknown
filter is shown when needed. All = Pro + Ultra + Free + Unknown; each account belongs
to exactly one category. OAuth login already attempts a quota refresh; a failed or
incomplete plan observation stays unknown across restarts until a later refresh
reports it.

## Accounts without the aicode permission

Antigravity 2.39 and later sign a personal account out right after launch when
its token was authorized without `https://www.googleapis.com/auth/aicode`. A
refresh token keeps the scopes granted at consent, so refreshing cannot add the
permission; the account has to be authorized again. New Google authorizations
request it.

agy-switch records the scopes Google reports for each token: from the token
response when an access token is issued or refreshed, and for older saved accounts
once from Google's public `tokeninfo` endpoint during a quota refresh. An account
whose recorded scopes lack aicode shows a Re-auth badge in the list and cards, a
Re-auth filter appears, and `accounts list` and the terminal picker mark it
`[re-auth required]`. Smart switching skips it. Add the account again with Google
authorization to clear the mark. Accounts whose scopes are not recorded yet, GCP
ToS accounts and Unified Google Session tokens (`flexible-api` scope) are never
flagged.

OAuth loopback callbacks accept fragmented HTTP headers and tolerate unrelated
requests or browser preconnections. Only a callback with the matching state can
complete the flow. Individual reads and the five-minute flow are bounded;
cancelling releases listeners and pending reads. Logs do not include callback
request text or token fragments.

To sign in on another device, copy the
authorization URL without clicking Start OAuth. Keep the dialog open and paste
the full callback URL into the same dialog within five minutes of link creation.
If the session expires, select **New URL** and repeat sign-in with the new link.

## Export and restore

JSON export is the last action for each account and in the selected-account
toolbar, after the regular account controls. The suggested filename includes the
local date and time to the second, for example
`antigravity-accounts-2026-10-12_03-05-00.json`. Version 2 exports
preserve refresh tokens, OAuth client/profile metadata, project ID, name and remark.
They omit access tokens, device identifiers and quota caches. On Unix the saved
file uses mode 0600. The add-account dialog accepts that file, older token-only JSON
and pasted refresh tokens; restored accounts are validated before saving.
Exported files contain login credentials and should be kept private.

The local-import file picker accepts JSON exports as well as SQLite databases.
JSON batches are validated before importing; partial failures are counted and
remain visible instead of being reported as complete success. The exported OAuth
client key is used when validating restored credentials.

## Network routing

Network settings default to the system proxy. Explicit HTTP/HTTPS/ALL_PROXY
environment variables take precedence. macOS system fixed proxies, Windows Internet
Settings, GNOME desktop fixed proxies and KDE kioslaverc fixed proxies are read
when constructing a client. Google requests share a short-lived client pool; proxy
changes take effect on new requests after at most two seconds. Loopback App RPC
remains direct.

Settings also provide manual HTTP, HTTPS, SOCKS5/SOCKS5h routing and direct mode.
Mode changes apply automatically. A valid manual address applies after a short
typing pause, on leaving the field or on Enter; incomplete or invalid addresses
retain the previously applied routing. No separate Save action is needed.
PAC scripts and automatic proxy discovery are not evaluated; users with those
settings receive a message to enter the proxy tool's local HTTP or SOCKS address.
Other Linux desktops can use environment variables or the manual setting. TUN is
not required for fixed-proxy routing. New settings apply to authorization,
refresh-token import, quota requests, pricing and update downloads.

## Google permissions requested at sign-in

Sign-in uses Antigravity's own OAuth clients, and the resulting credential is the
one Antigravity reads after a switch. The requested scopes therefore follow what
the client needs, not only what Switch calls itself.

| Scope | Used for |
|---|---|
| `openid`, `userinfo.email`, `userinfo.profile` | Identify the account and show its name |
| `cloud-platform` | Classic sign-in: resolve the project and read plan and quota from the Cloud Code endpoints |
| `aicode` | Classic sign-in: Antigravity 2.40+ signs an account out when this is missing |
| `cclog`, `experimentsandconfigs` | Classic sign-in: part of the Antigravity client's own request; Switch makes no call with them |
| `flexible-api` | Unified sign-in: the single scope `agy login` requests; quota comes from the AICode endpoint |

`cloud-platform` is a broad Google Cloud permission. What it can reach depends on
the account's own roles, so an account with access to Cloud projects exposes them
to any program holding the token. New sign-ins use the Unified client, which does
not request it. Narrower classic scopes have not been verified against project
discovery, quota checks and the clients. Declining consent leaves the account
unadded; nothing is saved.
