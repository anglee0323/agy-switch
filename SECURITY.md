# Security policy

[简体中文](#安全说明)

## Report a vulnerability

Please report security problems privately: open the
[Security tab](https://github.com/anglee0323/agy-switch/security) and choose
**Report a vulnerability**. Do not put details, tokens or account data in a public
issue. Fixes go into the latest release, so please check that version first.

## How saved credentials are stored

- Accounts are saved as JSON in `~/.antigravity_tools`, including their OAuth access
  and refresh tokens. The files are **not encrypted**. On macOS and Linux they are
  readable only by your user; on Windows they rely on your profile's permissions.
- An exported account file also holds refresh tokens in plain text. Anyone who gets a
  copy can use those accounts. Keep it out of synced and shared folders and delete it
  after importing.
- Backups of your home folder include these files. If a copy may have leaked, remove
  the app's access at [Google Account connections](https://myaccount.google.com/connections)
  and sign in again.

---

## 安全说明

### 报告漏洞

请私下报告安全问题：打开仓库的
[Security 标签页](https://github.com/anglee0323/agy-switch/security)，点击
**Report a vulnerability**。不要在公开 issue 里写细节、令牌或账号数据。修复只进入最新版本，
报告前请先确认最新版是否仍有问题。

### 凭据如何保存

- 账号以 JSON 保存在 `~/.antigravity_tools`，其中包含 OAuth 访问令牌和刷新令牌，**没有加密**。
  在 macOS 和 Linux 上只有当前用户可读；在 Windows 上依靠用户目录自身的权限。
- 导出的账号文件同样以明文保存刷新令牌，拿到文件的人就能使用这些账号。请不要放进同步或共享文件夹，
  导入完成后及时删除。
- 用户目录的备份会包含这些文件。如果怀疑副本已泄露，请在
  [Google 账号的关联应用](https://myaccount.google.com/connections)中移除授权，然后重新登录。
