# Credential-at-rest encryption design proposal

Status: proposal, no code in this change. This is the short design requested in
the review of #156 for the credential-storage part of that PR; it replaces the
approach carried there and leaves the blocking issues it raised addressable one
by one.

Goal: seal account refresh and access tokens at rest in the account store
under `~/.antigravity_tools` without changing how Antigravity, agy and
Antigravity IDE read their own credentials, and without stranding saved data
on downgrade.

## 1. Keychain ownership and ACL boundaries

- The vault key lives in a generic-password item that belongs to agy-switch
  (`agy-switch account vault`), created with macOS's default access controls.
  agy-switch never calls `SecAccess`, `SecTrustedApplicationCreateFromPath` or
  any other ACL-manipulating API, for its own item or anyone else's.
- Items owned by other products (the shared Antigravity/`agy` login item) are
  only read or written through the same path upstream uses today. Switching
  keeps their access lists exactly as they are: no create, no delete-and-
  recreate, no narrowing. If macOS prompts after a switch, that is the
  platform's existing behavior for the untouched item, not a new one.

## 2. Ad-hoc code identity

- Because released packages are ad-hoc signed, any keychain ACL that names a
  code identity changes with every release. The design therefore records no
  code requirement at all: macOS's default ACL governs our own vault item, and
  the user grants access through the normal one-time Keychain prompt.
- If the user denies that prompt, reads fail with one explicit error naming
  the remedy (allow agy-switch in Keychain Access, or unlock the login
  keychain). Denial never rewrites or deletes stored accounts, so allowing
  access later restores everything without re-authentication.

## 3. Data format, migration, downgrade and recovery

- Per-account envelope `v1:` JSON: AES-256-GCM ciphertext, a fresh nonce per
  write, and additional authenticated data binding the account id and storage
  path so a sealed blob cannot be moved between accounts or stores. Only
  tokens are sealed; email, labels and quota summaries stay readable so the
  UI keeps working when the key is unavailable.
- Opt-in and staged: a settings toggle (default off for at least one release)
  with a one-time explanation. The read path accepts plaintext and `v1:`
  during the transition, and plaintext is re-sealed only on the next ordinary
  save after opt-in — never silently on read.
- Downgrade: `agy-switch` account export (native picker, existing command)
  writes a portable archive; the downgrade procedure is export, downgrade,
  import. 4.10.x releases keep reading plaintext stores, so a store the user
  never opted in remains untouched.
- Headless and CLI: on macOS the vault key sits in the login Keychain, so a
  locked keychain or SSH session produces the explicit error from section 2
  (with `security unlock-keychain` guidance) instead of a silent plaintext
  fallback. Linux and Windows keep a `0600` sibling key file inside the data
  directory; the settings page states that bound plainly.
- Recovery: losing the vault key loses the sealed tokens only. Re-running
  OAuth sign-in for the affected accounts restores them; nothing else in the
  saved data is affected.

## 4. Preserving the existing write-race behavior

- The per-account file locks added with the remark/quota race fix (#143)
  stay. Encryption wraps the same serialized read/modify/write section
  rather than replacing the locking layer, and a regression test writes a
  remark and refreshes quota concurrently on a sealed account to prove it.

## Verification plan

- Isolated `ABV_DATA_DIR` fixtures: opt-in migration from legacy plaintext,
  round-trip, cross-account AAD rejection, export/import downgrade path, and
  the locked-keychain error on macOS with a synthetic item in an isolated
  test keychain.
- Concurrent remark/quota writers on a sealed account (section 4).
- Native GUI acceptance keeps running the one-time migration on synthetic
  fixtures before snapshotting expected files.
