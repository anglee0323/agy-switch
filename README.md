<div align="center">
  <img src="branding/app-icon.png" width="88" height="88" alt="AntiGravity Switch icon">
  <h1>AntiGravity Switch</h1>
  <p>Manage your Antigravity accounts, switch accounts, and keep track of usage.</p>
  <p><a href="README.zh-CN.md">简体中文</a> · <a href="#installation">Install</a> · <a href="https://github.com/anglee0323/agy-switch/releases/latest">Download</a> · <a href="docs/cli.md">CLI guide</a></p>
</div>

## What it does

AntiGravity Switch brings your Antigravity accounts into one place. See which accounts have quota left, choose the one you want to use, and review token usage recorded on your machine. Use the desktop app, the menu bar or system tray, or the terminal—all share the same saved accounts.

- **Manage accounts:** add accounts, check quotas and reset times, edit remarks, reorder accounts, disable unavailable ones, and export or restore accounts across devices.
- **Switch quickly:** select an account from the app or quick dashboard. Optional smart switching selects a backup account when quota runs low.
- **Understand usage:** see input, output and cached tokens, usage trends, and estimated API costs by model.
- **Work from the terminal:** manage accounts, edit switching policies, sort candidates, and check for updates with keyboard controls or commands.

### Supported clients

| Client | What AntiGravity Switch synchronizes |
| --- | --- |
| Antigravity desktop app | The selected account's desktop credentials |
| Antigravity CLI (`agy`) | The native CLI session alongside desktop credentials; initialize the client first |
| Antigravity IDE | Before 2.6: the standalone IDE's own credentials. 2.6 and later share the desktop sign-in and reopen with it |
| Antigravity extension for VS Code | Extension credentials without restarting the VS Code host |

The account page and quick dashboard switch App and initialized `agy` sessions together. Independent IDE switching is available through the management CLI and smart-switch settings for IDE versions before 2.6; IDE 2.6 and later share the App sign-in, so switching the App also reopens a running IDE. In smart-switch settings, choose Global Sync, Desktop App & CLI, Antigravity IDE, or VS Code Extension. Install and initialize the clients you use first. Compatibility depends on the installed client version and credential store; switching does not migrate running tasks. The management command `agy-switch` is separate from Google's `agy`. [Account scopes](docs/account-scopes.md)

<table>
  <tr>
    <td width="72%" valign="top"><strong>Usage dashboard</strong><br><img src="docs/screenshots/2026-10-06/dashboard-en.png" alt="Usage dashboard"></td>
    <td width="28%" valign="top"><strong>macOS menu bar</strong><br><img src="docs/screenshots/2026-10-06/menu-bar-en.png" alt="macOS menu bar"></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" valign="top"><strong>Account list</strong><br><img src="docs/screenshots/2026-10-06/accounts-list-en.png" alt="Account list"></td>
    <td width="50%" valign="top"><strong>Account cards</strong><br><img src="docs/screenshots/2026-10-06/accounts-cards-en.png" alt="Account cards"></td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%" valign="top"><strong>Settings</strong><br><img src="docs/screenshots/2026-10-06/settings-en.png" alt="Settings"></td>
    <td width="50%" valign="top"><strong>Terminal dashboard</strong><br><img src="docs/screenshots/2026-10-06/cli-en.png" alt="Terminal dashboard"></td>
  </tr>
</table>

This gallery shows macOS 4.9.0; later changes are described below and in the linked guides. Menu bar usage and quotas are example data. Account remarks retain the language entered by the user. [Screenshot sources](docs/screenshots/2026-10-06/README.md)

## Installation

Download the package for your platform from **[GitHub Releases](https://github.com/anglee0323/agy-switch/releases/latest)**. The current release is **4.10.20**. The application is called AntiGravity Switch; the repository and terminal command are `agy-switch`.

| Platform | Desktop package | Terminal access |
| --- | --- | --- |
| macOS · Apple Silicon | Homebrew or macOS ARM64 ZIP | Included with Homebrew |
| Windows · x64 | Windows x64 installer | Included in the installer; separate console ZIP available |
| Linux · x64 | Linux AMD64 deb | Included in the deb; separate console tarball available |

Intel Mac, Windows ARM and Linux ARM packages are not currently provided. Linux desktop packages use Ubuntu 22.04 as the build baseline. The Linux CLI runs without a display but still requires GTK3/WebKitGTK runtime libraries.

### macOS

Install the app and CLI with Homebrew:

```sh
brew tap anglee0323/agy-switch https://github.com/anglee0323/agy-switch.git
brew install --cask anglee0323/agy-switch/agy-switch
```

Homebrew 7 and later refuses to load third-party casks until the tap is trusted. If it reports an untrusted tap, review the repository, run `brew trust --tap anglee0323/agy-switch` (or the command Homebrew prints) and retry. This is Homebrew's own check and does not change macOS signature or Gatekeeper behavior.

Alternatively, download the **macOS ARM64 ZIP**, unzip it, and move the app into Applications. [Homebrew installation and upgrades](docs/homebrew.md)

### Windows

Download and run the **Windows x64 installer** (`agy-switch-<version>-windows-x64-setup.exe`). It supports English and Simplified Chinese and installs for the current user.

For terminal use only, extract the **Windows x64 console ZIP**, open PowerShell in that folder, and run:

```powershell
.\agy-switch.exe
```

[Windows installation and troubleshooting](docs/windows.md)

### Linux

Download the **Linux AMD64 deb**, then install it using the actual filename:

```sh
sudo apt install ./agy-switch-4.10.20-linux-amd64.deb
agy-switch-desktop       # desktop app
agy-switch              # terminal dashboard
```

For terminal use only, download the **Linux AMD64 console tarball**. Desktop tray support depends on your desktop environment. [Linux dependencies and setup](docs/linux.md)

**System trust checks:** the current macOS release has no Developer ID signing or notarization, and the Windows installer has no Authenticode signing. Your system may block launch or display security prompts. Homebrew does not bypass these checks. Package SHA-256 values are listed in the release manifest; update signatures are included in the update feed. [Package verification and current limitations](docs/maintainers/4.10.20-public-acceptance.md)

## First use

1. **Add an account** — Open Accounts and choose the add button. Use Google authorization, a refresh token, or a local import. The terminal dashboard also supports authorization and masked token entry.
2. **Refresh quotas** — Check each account's remaining quota and reset time before choosing one.
3. **Switch accounts** — Save your work in Antigravity, then select Switch. Switching may close and reopen the client. Confirm the active account in Antigravity afterward.
4. **Set your preferences** — In Settings, choose your language, theme and quick-dashboard display. Enable smart switching if you want automatic backup selection; it is off by default.

Antigravity App includes its own Simplified Chinese interface, so AntiGravity Switch no longer injects a translation into it.

## Everyday use

| To… | Go to… |
| --- | --- |
| Check recent usage or model costs | Dashboard; choose a date range and Token usage or Estimated cost |
| Check recent first-text latency and body output speed | Dashboard; medians from up to 10 local text responses across models and desktop/CLI, with sample count ([details](docs/response-performance.md)) |
| Choose and reorder homepage summary cards | Settings > General > Dashboard cards; selections and drag order save automatically |
| Compare five-hour and weekly quotas | Accounts; choose the quota window and list or card view |
| Estimate what a quota is worth | Accounts; enable quota value in Settings to see consumed and remaining value in USD/CNY with token equivalents ([details](docs/quota-valuation.md)) |
| Set account remarks or change account order | Accounts; edit a remark or drag an account into position |
| Export or restore accounts | Accounts; use the trailing Export action for one account or a selection, then restore JSON through Add account ([details](docs/account-scopes.md)) |
| Retry an unknown account plan | Accounts > Unknown; refresh quota to retry plan detection |
| Configure a network proxy | Settings > General Preferences > Network proxy; follows system settings by default, changes apply automatically ([routing](docs/account-scopes.md#network-routing)) |
| Check quotas and switch without the main window | macOS menu bar, or Windows/Linux tray dashboard |
| Choose which model families the quick dashboard shows | Settings; Gemini, Claude/GPT, or both |
| Show reset countdowns | Settings; on hover, always visible, or hidden |
| Configure automatic switching | Settings; choose switch timing, account selection order, thresholds and backup candidates |

Smart switching has two separate choices: **when to switch** (wait for inactivity or act at the threshold), and **which account to choose** (priority order or round robin). Reorder backup candidates to suit your workflow. The background scheduler runs in the desktop app; CLI settings change the same policy but do not start a scheduler.

## Terminal use

Run `agy-switch` without arguments for the interactive dashboard. Use ↑/↓ or Tab to select, Enter/→ to open, and Esc/← to return. The settings editor uses Space to select candidates and Shift+↑/↓ to reorder them.

```sh
agy-switch                       # interactive dashboard
agy-switch accounts list         # saved accounts
agy-switch quota                 # cached quota for the selected account
agy-switch stats                 # local usage and estimated cost
agy-switch refresh               # fetch current quotas
agy-switch switch user@example.com
agy-switch policy show --json    # switching policy
agy-switch update check          # check for a newer release
```

Use the console executable as `.\agy-switch.exe` in PowerShell. Read commands use local caches; use `refresh` for current quotas. JSON output, policy editing, sorting commands and exit codes are covered in the [CLI guide](docs/cli.md).

`agy-switch` manages accounts. Google's `agy` runs Antigravity tasks. A switch also synchronizes an initialized native `agy` session; start a new invocation afterward because an existing task may retain its previous credentials.

## Quotas, costs and updates

### Quota readings

They are the remaining quota reported for each account and window. The quick dashboard's aggregate is an equal-weight average of valid account readings, with an available-account count; it is not a combined token balance. Missing or stale readings are shown as unknown. By default, bars are green above 60%, yellow from 20–60%, and red below 20%.

A reported Gemini 4 Argon weekly pool or Gemini 4 Carbon pool stays separate from shared Gemini quota. Visibility depends on what the account API reports. [Data sources and limits](docs/quota-pools.md)

Quota readings come from Antigravity's internal quota APIs. Google has said that third-party software calling these APIs with a user's credentials can get the account suspended. From 4.10.19, automatic quota refresh is off by default: quotas are queried only when you refresh them, and adding or importing an account does not query its quota. Low-quota switching needs automatic refresh to monitor quota. You can turn it on in Settings → Quota & Models, at your own risk.

### Cost estimates

The estimate covers the API-equivalent cost of recorded usage using known model prices. Gemini experiment and thinking labels such as `gemini-3.8-flash-exp-b` and `Gemini 3.8 Flash (High)` use the same version's basic model rates unless the price catalog provides an exact rate. Gemini 4 Carbon/Hydrogen effort tiers and Claude 5.5 effort tiers use their own model rates. Flash Lite and media models stay separate. Unknown or conflicting rates are marked Unpriced and excluded from the estimated total. Rates are parsed once a day from Google's Gemini and Anthropic's Claude pricing pages; a page that cannot be parsed falls back to the built-in table and is reported as a warning. The desktop app refreshes its pricing cache; CLI reads use that local cache. [Pricing rules](docs/dashboard-overview.md)

### Local usage freshness

The homepage scans local records every minute while visible and when returning to the window. Scan time and latest usage-record time are separate: a background command can keep running after the model finishes replying, without generating more Antigravity tokens. Refresh rereads local records. [Dashboard details](docs/dashboard-overview.md)

### Running tasks

Save your work before switching. Tasks already in progress stay with their original session. Smart switching reads live task state and waits when it cannot confirm idle, but cannot prevent new work from starting afterward or migrate a running task. If a switch fails, inspect the client before retrying because credentials may have been partially updated. [Switching behavior](docs/low-quota-switching.md)

### Updates

In the app, check for updates and choose **Download and install** when available. Platform permissions and trust checks still apply. From 4.9.1, a Mac installation that fails system trust checks opens the release page before downloading and requires a manual update. Unattended Mac installation remains blocked by the signing limitation described above. Homebrew users can update through:

```sh
brew update
brew upgrade --cask anglee0323/agy-switch/agy-switch
```

The CLI checks for updates but does not install them. [Update behavior by platform](docs/software-updates.md)

### Local data

Accounts and preferences are stored in `~/.antigravity_tools`. Set `ABV_DATA_DIR` to use another location, and use the same value for the app and CLI. Credentials are sensitive local files. Usage is read from local Antigravity databases and archives; conversation content is not uploaded. Token counts are kept for 90 days, so usage stays after a conversation is deleted. Google authorization and quota requests, pricing synchronization and update checks use the network. The project does not operate a credential relay.

## Further reading and development

[CLI reference](docs/cli.md) · [macOS/Homebrew](docs/homebrew.md) · [Windows](docs/windows.md) · [Linux](docs/linux.md) · [Platform validation](docs/maintainers/native-gui-acceptance.md) · [Release checklist](docs/maintainers/release-checklist.md)

To build from source, use Node.js 22+, Rust stable and the dependencies in your platform guide:

```sh
npm ci
npm run tauri dev
```

`main` can contain maintenance changes newer than the latest public release. Source builds retain the current version number until release preparation; record `git rev-parse HEAD` to identify the code being built.

Use the [Apple Silicon source-build recipe](docs/homebrew.md#build-from-source) on macOS, `./scripts/build-windows.ps1` on Windows, or `./scripts/build-linux-deb.sh --native` / `--docker` on Linux. Native-window, CLI and package validation records are linked above; a successful build alone does not establish every real-account or desktop integration scenario.

Derived from [lbjlaq/Antigravity-Manager](https://github.com/lbjlaq/Antigravity-Manager). Licensed under [CC BY-NC-SA 4.0](LICENSE).

## Community

[LINUX DO](https://linux.do)
