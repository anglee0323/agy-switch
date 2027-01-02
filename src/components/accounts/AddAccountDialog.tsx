import { useState, useEffect, useRef } from 'react';
import { Check, CheckCircle2, Copy, Loader2, Plus, XCircle } from 'lucide-react';
import { useAccountStore } from '../../stores/useAccountStore';
import { useTranslation } from 'react-i18next';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { request as invoke } from '../../utils/request';
import { isTauri } from '../../utils/env';
import { cn } from '../../utils/cn';
import Dialog from '../ui/Dialog';
import Segmented from '../ui/Segmented';
import { parseAccountTransfer } from '../../utils/accountTransfer';
import { importAccountTransfer, importLocalAccountsReport, type LocalImportSource } from '../../services/accountService';
import { copyToClipboard } from '../../utils/clipboard';

interface AddAccountDialogProps {
    onAdd: (email: string, refreshToken: string) => Promise<void>;
}

type Status = 'idle' | 'loading' | 'success' | 'error';

function AddAccountDialog({ onAdd }: AddAccountDialogProps) {
    const { t } = useTranslation();
    const fetchAccounts = useAccountStore(state => state.fetchAccounts);
    const [isOpen, setIsOpen] = useState(false);
    const [activeTab, setActiveTab] = useState<'oauth' | 'token' | 'import'>(isTauri() ? 'oauth' : 'token');
    const [refreshToken, setRefreshToken] = useState('');
    const [oauthUrl, setOauthUrl] = useState('');
    const [oauthUrlCopied, setOauthUrlCopied] = useState(false);
    const [manualCode, setManualCode] = useState('');

    // UI State
    const [status, setStatus] = useState<Status>('idle');
    const [importSources, setImportSources] = useState<LocalImportSource[]>([]);
    const [message, setMessage] = useState('');

    const { startOAuthLogin, completeOAuthLogin, cancelOAuthLogin, importFromCustomDb } = useAccountStore();

    const loginRef = useRef<symbol | null>(null);
    const submissionRef = useRef<symbol | null>(null);
    const [remaining, setRemaining] = useState(0);

    // Mirror the five-minute lifetime in oauth_server.rs for display only.
    // The backend still validates the original redirect, state and deadline.
    useEffect(() => {
        if (!isOpen || !oauthUrl) return;
        const deadline = Date.now() + 300_000;
        setRemaining(300);
        const timer = window.setInterval(() => {
            const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
            setRemaining(previous => Math.min(previous, seconds));
            if (!seconds) window.clearInterval(timer);
        }, 1000);
        return () => window.clearInterval(timer);
    }, [isOpen, oauthUrl]);

    const oauthUrlRef = useRef(oauthUrl);
    const statusRef = useRef(status);
    const activeTabRef = useRef(activeTab);
    const isOpenRef = useRef(isOpen);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => () => {
        if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    }, []);

    useEffect(() => {
        oauthUrlRef.current = oauthUrl;
        statusRef.current = status;
        activeTabRef.current = activeTab;
        isOpenRef.current = isOpen;
    }, [oauthUrl, status, activeTab, isOpen]);

    // Reset state when dialog opens or tab changes
    useEffect(() => {
        if (isOpen) {
            resetState();
        }
    }, [isOpen, activeTab]);

    // Listen for OAuth URL
    useEffect(() => {
        if (!isTauri()) return;
        let unlisten: (() => void) | undefined;

        const setupListener = async () => {
            unlisten = await listen('oauth-url-generated', (event) => {
                if (isOpenRef.current && loginRef.current) setOauthUrl(event.payload as string);
            });
        };

        setupListener();

        return () => {
            if (unlisten) unlisten();
        };
    }, []);

    // Listen for OAuth callback completion (user may open the URL manually without clicking Start)
    useEffect(() => {
        if (!isTauri()) return;
        let unlisten: (() => void) | undefined;

        const setupListener = async () => {
            unlisten = await listen('oauth-callback-received', async () => {
                if (!isOpenRef.current) return;
                if (activeTabRef.current !== 'oauth') return;
                if (statusRef.current === 'loading' || statusRef.current === 'success') return;
                if (!oauthUrlRef.current) return;

                if (!submissionRef.current) await runOAuth(completeOAuthLogin);
            });
        };

        setupListener();

        return () => {
            if (unlisten) unlisten();
        };
    }, [completeOAuthLogin, t]);

    // Pre-generate OAuth URL when dialog opens on OAuth tab (so URL is shown BEFORE "Start OAuth")
    useEffect(() => {
        if (!isOpen) return;
        if (activeTab !== 'oauth') return;
        if (oauthUrl) return;

        let disposed = false;
        invoke<any>('prepare_oauth_url')
            .then((res) => {
                const url = typeof res === 'string' ? res : res?.url;
                if (!url || url.length === 0) return;
                // A late reply must not cancel a newer dialog's prepared flow.
                if (disposed) return;
                setOauthUrl(url);
            })
            .catch((e) => {
                console.error('Failed to prepare OAuth URL:', e);
            });

        return () => {
            disposed = true;
        };
    }, [isOpen, activeTab, oauthUrl, cancelOAuthLogin]);

    // If user navigates away from OAuth tab, cancel prepared flow to release the port.
    useEffect(() => {
        if (!isOpen) return;
        if (activeTab === 'oauth') return;
        if (!oauthUrl) return;

        cancelOAuthLogin().catch(() => { });
        setOauthUrl('');
        setOauthUrlCopied(false);
    }, [isOpen, activeTab]);

    const resetState = () => {
        loginRef.current = null;
        submissionRef.current = null;
        if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
        setStatus('idle');
        setMessage('');
        setImportSources([]);
        setRefreshToken('');
        setOauthUrl('');
        setOauthUrlCopied(false);
        setManualCode('');
    };

    const closeDialog = async () => {
        if (activeTab === 'oauth') {
            await cancelOAuthLogin().catch(() => { });
        }
        setIsOpen(false);
        resetState();
    };

    // Only one command may receive the queued code. A second receiver can
    // replace the flow and discard the first command's PKCE verifier.
    const runOAuth = async (action: () => Promise<void>) => {
        if (loginRef.current) return;
        const login = Symbol();
        loginRef.current = login;
        const actionName = t('accounts.add.tabs.oauth');
        setStatus('loading');
        setMessage(`${actionName}...`);
        try {
            await action();
            if (loginRef.current !== login) return;
            setStatus('success');
            setMessage(`${actionName} ${t('common.success')}!`);

            // 延迟关闭,让用户看到成功状态
            closeTimerRef.current = setTimeout(() => {
                setIsOpen(false);
                resetState();
            }, 1500);
        } catch (error) {
            if (loginRef.current !== login) return;
            setStatus('error');

            // 改进错误信息显示
            let errorMsg = String(error);

            // 如果是 refresh_token 缺失错误,显示完整信息(包含解决方案)
            if (errorMsg.includes('Refresh Token') || errorMsg.includes('refresh_token')) {
                setMessage(errorMsg);
            } else if (errorMsg.includes('Tauri') || errorMsg.toLowerCase().includes('environment') || errorMsg.includes('环境')) {
                // 环境错误
                setMessage(t('common.environment_error', { error: errorMsg }));
            } else {
                // 其他错误
                setMessage(`${actionName} ${t('common.error')}: ${errorMsg}`);
            }
        } finally {
            if (loginRef.current === login) loginRef.current = null;
        }
    };

    const handleSubmit = async () => {
        if (!refreshToken) {
            setStatus('error');
            setMessage(t('accounts.add.token.error_token'));
            return;
        }

        setStatus('loading');

        let items;
        try { items = parseAccountTransfer(refreshToken); }
        catch { setStatus('error'); setMessage(t('accounts.add.token.error_token')); return; }
        const structured = /^[\s]*[\[{]/.test(refreshToken);
        const tokens = items.map(item => item.refresh_token);

        // 3. 批量添加
        let successCount = 0;
        let failCount = 0;

        for (let i = 0; i < tokens.length; i++) {
            const currentToken = tokens[i];
            setMessage(t('accounts.add.token.batch_progress', { current: i + 1, total: tokens.length }));

            try {
                if (structured) await importAccountTransfer(items[i]);
                else await onAdd("", currentToken);
                successCount++;
            } catch (error) {
                console.error(`Failed to add token ${i + 1}:`, error);
                failCount++;
            }
            // 稍微延迟一下,避免太快
            await new Promise(r => setTimeout(r, 100));
        }

        await fetchAccounts();
        // 4. 结果反馈
        if (successCount === tokens.length) {
            setStatus('success');
            setMessage(t('accounts.add.token.batch_success', { count: successCount }));
            closeTimerRef.current = setTimeout(() => {
                setIsOpen(false);
                resetState();
            }, 1500);
        } else if (successCount > 0) {
            // 部分成功
            setStatus('success'); // 还是用绿色,但提示部分失败
            setMessage(t('accounts.add.token.batch_partial', { success: successCount, fail: failCount }));
            // 不自动关闭,让用户看到结果
        } else {
            // 全部失败
            setStatus('error');
            setMessage(t('accounts.add.token.batch_fail'));
        }
    };

    const handleOAuthWeb = async () => {
        try {
            setStatus('loading');
            setMessage(t('accounts.add.oauth.btn_start') + '...');

            // 1. 获取 URL (指向 /auth/callback)
            const res = await invoke<any>('prepare_oauth_url');
            const url = typeof res === 'string' ? res : res.url;

            if (!url) {
                throw new Error(t('accounts.add.oauth.error_no_url'));
            }

            setOauthUrl(url); // 确保链接在 UI 中可见，方便用户手动复制

            // 2. 打开新标签页 (响应用户反馈：Web 端直接使用新标签体验更好)
            const popup = window.open(url, '_blank');

            if (!popup) {
                setStatus('error');
                setMessage(t('accounts.add.oauth.popup_blocked'));
                return;
            }

            // 3. 监听消息
            const handleMessage = async (event: MessageEvent) => {
                // 安全检查: 如果定义了 ORIGIN 校验更好，这里暂时检查 data type
                if (event.data?.type === 'oauth-success') {
                    popup.close();
                    window.removeEventListener('message', handleMessage);

                    // 4. 成功后刷新列表
                    await fetchAccounts();

                    setStatus('success');
                    setMessage(t('common.success'));

                    closeTimerRef.current = setTimeout(() => {
                        setIsOpen(false);
                        resetState();
                    }, 1500);
                }
            };

            window.addEventListener('message', handleMessage);

            // 5. 检测窗口关闭 (用户手动关闭)
            const timer = setInterval(() => {
                if (popup.closed) {
                    clearInterval(timer);
                    window.removeEventListener('message', handleMessage);
                    if (statusRef.current === 'loading') { // 如果还在 loading 状态就关闭了，说明取消了
                        setStatus('idle');
                        setMessage('');
                    }
                }
            }, 1000);

        } catch (error) {
            console.error('OAuth Web Error:', error);
            setStatus('error');
            setMessage(`${t('common.error')}: ${error}`);
        }
    };

    const handleOAuth = () => {
        if (!isTauri()) {
            handleOAuthWeb();
            return;
        }
        // Default flow: opens the default browser and completes automatically.
        // (If user opened the URL manually, completion is also triggered by oauth-callback-received.)
        void runOAuth(startOAuthLogin);
    };

    const handleCompleteOAuth = () => {
        // Manual flow: user already authorized in their preferred browser, just finish the flow.
        void runOAuth(completeOAuthLogin);
    };

    const renewOAuth = async () => {
        if (loginRef.current || submissionRef.current) return;
        setStatus('loading');
        await cancelOAuthLogin();
        if (isOpenRef.current && activeTabRef.current === 'oauth') resetState();
    };

    const handleCopyUrl = async () => {
        if (oauthUrl) {
            const success = await copyToClipboard(oauthUrl);
            if (success) {
                setOauthUrlCopied(true);
                window.setTimeout(() => setOauthUrlCopied(false), 1500);
            }
        }
    };

    const handleManualSubmit = async () => {
        if (!manualCode.trim() || submissionRef.current || status === 'success') return;
        const submission = Symbol();
        submissionRef.current = submission;
        const alreadyWaiting = !!loginRef.current;
        if (!alreadyWaiting) {
            setStatus('loading');
            setMessage(t('accounts.add.oauth.manual_submitting'));
        }

        try {
            await invoke('submit_oauth_code', { callbackUrl: manualCode.trim() });
            if (submissionRef.current !== submission) return;
            setManualCode('');

            // Manual submission queues the code without a loopback event.
            // Start OAuth and "I already authorized" already wait for it.
            if (isTauri()) {
                if (!alreadyWaiting) await runOAuth(completeOAuthLogin);
            } else {
                setStatus('success');
                setMessage(t('accounts.add.oauth.manual_submitted'));
                closeTimerRef.current = setTimeout(async () => {
                    await fetchAccounts();
                    setIsOpen(false);
                    resetState();
                }, 2000);
            }
        } catch (error) {
            if (submissionRef.current !== submission) return;
            const errStr = String(error);
            if (errStr.includes("No active OAuth flow")) {
                setRemaining(0);
                setMessage(t('accounts.add.oauth.error_no_flow'));
                setStatus('error');
            } else if (errStr.includes('oauth_invalid_callback')) {
                setMessage(t('accounts.add.oauth.error_invalid_callback'));
                setStatus('error');
            } else if (errStr.includes('oauth_flow_not_waiting')) {
                setMessage(t('accounts.add.oauth.error_flow_not_waiting'));
                setStatus('error');
            } else {
                setMessage(`${t('common.error')}: ${errStr}`);
                setStatus('error');
            }
        } finally {
            if (submissionRef.current === submission) submissionRef.current = null;
        }
    };

    const handleImportDb = async () => {
        setStatus('loading'); setMessage(t('accounts.add.import.scan_btn') + '…'); setImportSources([]);
        try {
            const report = await importLocalAccountsReport();
            await fetchAccounts();
            setImportSources(report.sources);
            const failed = report.sources.filter(source => !['imported', 'duplicate'].includes(source.status)).length;
            setStatus(report.accounts.length ? 'success' : 'error');
            setMessage(t('accounts.add.import.summary', { success: report.accounts.length, failed }));
        } catch (error) { setStatus('error'); setMessage(String(error)); }
    };

    const handleImportCustomDb = async () => {
        try {
            if (!isTauri()) {
                alert(t('common.tauri_api_not_loaded') || 'Storage import only works in desktop app.');
                return;
            }
            const selected = await open({
                multiple: false,
                filters: [{
                    name: 'Account Export / VSCode DB',
                    extensions: ['json', 'vscdb']
                }, {
                    name: 'JSON Export',
                    extensions: ['json']
                }, {
                    name: 'VSCode DB',
                    extensions: ['vscdb']
                }, {
                    name: 'All Files',
                    extensions: ['*']
                }]
            });

            if (selected && typeof selected === 'string') {
                setStatus('loading');
                setMessage(t('accounts.add.import.file_btn') + '…');
                const report = await importFromCustomDb(selected);
                if (report.failed > 0) {
                    setStatus(report.imported > 0 ? 'success' : 'error');
                    setMessage(report.imported > 0
                        ? t('accounts.add.token.batch_partial', { success: report.imported, fail: report.failed })
                        : t('accounts.add.token.batch_fail'));
                } else {
                    setStatus('success');
                    setMessage(t('accounts.add.token.batch_success', { count: report.imported }));
                    closeTimerRef.current = setTimeout(() => { setIsOpen(false); resetState(); }, 1500);
                }
            }
        } catch (err) {
            setStatus('error');
            setMessage(String(err));
        }
    };

    // 状态提示组件
    const StatusAlert = () => {
        if (status === 'idle' || !message) return null;

        const Icon = status === 'loading' ? Loader2 : status === 'success' ? CheckCircle2 : XCircle;
        return (
            <div
                role={status === 'error' ? 'alert' : 'status'}
                className={cn('mb-4 flex gap-2.5 rounded-lg px-3 py-2.5 text-sm', status === 'loading' ? 'bg-accent-soft text-accent' : status === 'success' ? 'bg-ok-soft text-ok-text' : 'bg-bad-soft text-bad-text')}
            >
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', status === 'loading' && 'animate-spin')} aria-hidden />
                <div className="min-w-0 break-words">
                    <p>{message}</p>
                    {importSources.length > 0 && <>
                        <p className="mt-2">{t('accounts.add.import.failure_hint')}</p>
                        <ul className="mt-2 space-y-1 text-xs">
                            {importSources.map((source, index) => <li key={index} className="break-all">{source.source}: {t('accounts.add.import.status_' + source.status)}</li>)}
                        </ul>
                    </>}
                </div>
            </div>
        );
    };

    const busy = status === 'loading', finished = busy || status === 'success';

    return (
        <>
            <button type="button" className="btn btn-primary" onClick={() => setIsOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden />
                {t('accounts.add_account')}
            </button>

            {isOpen && (
                <Dialog
                    title={t('accounts.add.title')}
                    titleId="add-account-title"
                    className="max-w-lg"
                    onClose={() => void closeDialog()}
                    footer={<>
                        <button type="button" className="btn" onClick={() => void closeDialog()}>{t('accounts.add.btn_cancel')}</button>
                        {activeTab === 'token' && (
                            <button type="button" className="btn btn-primary" onClick={status === 'success' ? () => void closeDialog() : handleSubmit} disabled={busy}>
                                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                                {t('accounts.add.btn_confirm')}
                            </button>
                        )}
                    </>}
                >
                    <div className="mb-4">
                        <Segmented
                            label={t('accounts.add.title')}
                            options={(['oauth', 'token', 'import'] as const).map(value => ({ value, label: t(`accounts.add.tabs.${value}`) }))}
                            value={activeTab}
                            onChange={setActiveTab}
                        />
                    </div>
                    {!isTauri() && <p className="mb-4 rounded-lg bg-accent-soft px-3 py-2.5 text-accent">{t('accounts.add.oauth.web_hint')}</p>}
                    <StatusAlert />

                    {activeTab === 'oauth' && (
                        <div className="space-y-4">
                            <p className="text-muted">{t('accounts.add.oauth.desc')}</p>
                            <button type="button" className="btn btn-primary h-9 w-full" onClick={handleOAuth} disabled={finished}>
                                {t(busy ? 'accounts.add.oauth.btn_waiting' : 'accounts.add.oauth.btn_start')}
                            </button>
                            {oauthUrl && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between text-xs text-muted">
                                        <span>{t('accounts.add.oauth.link_label')} · {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</span>
                                        <button type="button" className="text-accent hover:underline disabled:opacity-50" onClick={renewOAuth} disabled={finished}>{t('accounts.add.oauth.renew')}</button>
                                    </div>
                                    <button type="button" className="btn h-9 w-full justify-start" onClick={handleCopyUrl} disabled={remaining === 0} title={t('accounts.add.oauth.link_click_to_copy')}>
                                        {oauthUrlCopied ? <Check className="h-4 w-4 shrink-0 text-ok-text" aria-hidden /> : <Copy className="h-4 w-4 shrink-0" aria-hidden />}
                                        <code className="min-w-0 flex-1 truncate text-left text-xs text-muted">{oauthUrl}</code>
                                        <span>{t(oauthUrlCopied ? 'accounts.add.oauth.copied' : 'accounts.add.oauth.copy_link')}</span>
                                    </button>
                                    <button type="button" className="btn h-9 w-full" onClick={handleCompleteOAuth} disabled={finished}>{t('accounts.add.oauth.btn_finish')}</button>
                                </div>
                            )}
                            {/* Always available, so a stuck browser flow can still be finished by hand. */}
                            <div className="space-y-2 border-t border-line pt-4">
                                <label htmlFor="oauth-manual-code" className="block text-xs text-muted">{t('accounts.add.oauth.manual_hint')}</label>
                                <div className="flex gap-2">
                                    <input
                                        id="oauth-manual-code"
                                        type="text"
                                        className="field h-9 min-w-0 flex-1"
                                        placeholder={t('accounts.add.oauth.manual_placeholder')}
                                        value={manualCode}
                                        onChange={event => setManualCode(event.target.value)}
                                    />
                                    <button type="button" className="btn h-9" onClick={handleManualSubmit} disabled={!manualCode.trim() || status === 'success'}>{t('common.submit')}</button>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'token' && (
                        <div className="space-y-2">
                            <textarea
                                aria-label={t('accounts.add.token.label')}
                                className="field h-40 w-full resize-y py-2 font-mono text-xs leading-relaxed"
                                placeholder={t('accounts.add.token.placeholder')}
                                value={refreshToken}
                                onChange={event => setRefreshToken(event.target.value)}
                                disabled={finished}
                            />
                            <p className="text-xs text-muted">{t('accounts.add.token.hint')}</p>
                            <input
                                type="file"
                                accept=".json,application/json"
                                aria-label={t('accounts.add.token.choose_file')}
                                disabled={busy}
                                className="block w-full text-xs text-muted file:mr-3 file:h-7 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-line file:bg-surface file:px-3 file:text-sm file:text-fg hover:file:bg-sunk"
                                onChange={async event => { const file = event.target.files?.[0]; if (file) { setRefreshToken(await file.text()); setStatus('idle'); } }}
                            />
                        </div>
                    )}

                    {activeTab === 'import' && (
                        <div className="divide-y divide-line">
                            <section className="space-y-2 pb-4">
                                <h3 className="font-semibold">{t('accounts.add.import.scan_title')}</h3>
                                <p className="text-xs text-muted">{t('accounts.add.import.scan_desc')}</p>
                                <button type="button" className="btn btn-primary" onClick={handleImportDb} disabled={busy}>
                                    {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                                    {t('accounts.add.import.scan_btn')}
                                </button>
                            </section>
                            <section className="space-y-2 pt-4">
                                <h3 className="font-semibold">{t('accounts.add.import.file_title')}</h3>
                                <p className="text-xs text-muted">{t('accounts.add.import.file_desc')}</p>
                                <button type="button" className="btn" onClick={handleImportCustomDb} disabled={busy || (status === 'success' && importSources.length === 0)}>{t('accounts.add.import.file_btn')}</button>
                            </section>
                        </div>
                    )}
                </Dialog>
            )}
        </>
    );
}

export default AddAccountDialog;
