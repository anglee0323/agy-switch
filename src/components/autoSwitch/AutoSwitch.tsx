import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Account } from '../../types/account';
import { AutoSwitchConfig, AutoSwitchStatus, AutoSwitchTarget } from '../../types/autoSwitch';
import * as service from '../../services/autoSwitchService';
import { listAccounts, getCurrentAccount } from '../../services/accountService';
import { isTauri } from '../../utils/env';
import Dialog from '../ui/Dialog';
import { SettingPanel, SettingRow } from '../ui/SettingRow';
import Switch from '../ui/Switch';
import { CandidateAccounts } from './CandidateAccounts';

function useStatus() {
    const [status, setStatus] = useState<AutoSwitchStatus | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        if (!isTauri()) return;
        let live = true; let reading = false;
        const read = async () => {
            if (reading) return; reading = true;
            try { const s = await service.getAutoSwitchStatus(); if (live) { setStatus(s); setError(''); } }
            catch { if (live) setError('status_failed'); }
            finally { reading = false; }
        };
        void read(); const timer = setInterval(read, 3000);
        return () => { live = false; clearInterval(timer); };
    }, []);
    return { status, setStatus, error };
}

const CLOSING = ['clients_running', 'closing_clients', 'client_close_failed'];

function StatusBody({ status }: { status: AutoSwitchStatus }) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [guide, setGuide] = useState(false);
    const reason = status.reason || (status.phase === 'monitoring' ? 'monitoring' : 'checking');
    const closing = CLOSING.includes(status.reason || '');
    const action = async (cancel: boolean) => {
        setBusy(true);
        setError('');
        try {
            if (cancel && status.pending_id) await service.cancelAutoSwitch(status.pending_id);
            else await service.checkAutoSwitchNow();
        } catch {
            setError(t('auto_switch.action_failed'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
            <div className="min-w-[180px] flex-1 space-y-0.5">
                <p className="text-sm text-fg" role="status">
                    {status.remaining_percentage !== null && ['pending', 'switching'].includes(status.phase)
                        ? t('auto_switch.remaining', { percent: Math.floor(status.remaining_percentage) }) + t('auto_switch.status_separator') : ''}
                    {t(`auto_switch.reasons.${reason}`, { defaultValue: t('auto_switch.reasons.switch_failed') })}
                </p>
                {status.target_email && <p className="break-all text-xs text-muted">{t('auto_switch.next_account', { email: status.target_email })}</p>}
                {closing && <p className="max-w-[72ch] text-xs text-muted">{t(`auto_switch.${status.mode}_instructions`)}</p>}
                {status.phase === 'completed' && <p className="text-xs text-muted">{t('auto_switch.manual_continue')}</p>}
                {error && <p role="alert" className="text-xs text-bad-text">{error}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
                {status.mode === 'stop' && closing && <button type="button" onClick={() => setGuide(true)} className="btn">{t('auto_switch.stop_guide')}</button>}
                {status.pending_id && <button type="button" disabled={busy || status.phase === 'switching'} onClick={() => void action(true)} className="btn">{t('auto_switch.cancel')}</button>}
                <button type="button" disabled={busy || status.phase === 'switching'} onClick={() => void action(false)} className="btn">
                    <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden />
                    {t('auto_switch.check_now')}
                </button>
            </div>
            {guide && (
                <Dialog
                    title={t('auto_switch.stop_guide')}
                    titleId="auto-switch-guide-title"
                    onClose={() => setGuide(false)}
                    footer={<button type="button" data-autofocus onClick={() => setGuide(false)} className="btn btn-primary">{t('auto_switch.understood')}</button>}
                >
                    <ol className="list-decimal space-y-2 pl-5 text-sm">
                        <li>{t('auto_switch.stop_step_1')}</li><li>{t('auto_switch.stop_step_2')}</li><li>{t('auto_switch.stop_step_3')}</li>
                    </ol>
                    <p className="mt-3 text-sm text-warn-text">{t('auto_switch.stop_warning')}</p>
                </Dialog>
            )}
        </div>
    );
}

export function AutoSwitchStatusBar() {
    const { t } = useTranslation();
    const { status } = useStatus();
    if (!status || ['disabled', 'monitoring'].includes(status.phase)) return null;
    return <aside aria-label={t('auto_switch.title')} className="shrink-0 border-b border-line bg-warn-soft px-5 py-2.5"><StatusBody status={status} /></aside>;
}

interface ChoiceProps<T extends string> {
    legend: string;
    name: string;
    options: { value: T; label: string; description: string }[];
    value: T;
    disabled: boolean;
    onChange: (value: T) => void;
}

/** Both explanations stay visible, because picking one applies it at once. */
function Choice<T extends string>({ legend, name, options, value, disabled, onChange }: ChoiceProps<T>) {
    return (
        <fieldset className="px-4 py-3">
            <legend className="float-left mb-2 w-full text-sm">{legend}</legend>
            <div className="clear-both grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {options.map(option => (
                    <label key={option.value} className="flex cursor-pointer items-start gap-2.5">
                        <input type="radio" name={name} checked={value === option.value} disabled={disabled} onChange={() => onChange(option.value)} className="mt-0.5 h-4 w-4 shrink-0 accent-accent" />
                        <span><span className="block text-sm">{option.label}</span><span className="mt-0.5 block text-xs text-muted">{option.description}</span></span>
                    </label>
                ))}
            </div>
        </fieldset>
    );
}

export function AutoSwitchSettings() {
    const { t } = useTranslation();
    const { status, error: statusError } = useStatus();
    const [draft, setDraft] = useState<AutoSwitchConfig | null>(null);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [currentId, setCurrentId] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
    const [busy, setBusy] = useState(false);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
    const draftRef = useRef<AutoSwitchConfig | null>(null);
    const draftRevisionRef = useRef(0);
    const liveRef = useRef(true);

    const eligibleAccounts = accounts.filter(a => !a.disabled && !a.validation_blocked && !a.quota?.is_forbidden);

    const isConfigValid = (c: AutoSwitchConfig): boolean => {
        if (!c) return false;
        if (c.reserve_percentage < 1 || c.reserve_percentage > 98) return false;
        if (c.candidate_min_percentage <= c.reserve_percentage || c.candidate_min_percentage > 100) return false;
        if (!Number.isInteger(c.reserve_percentage) || !Number.isInteger(c.candidate_min_percentage)) return false;
        if (c.enabled && !c.candidate_account_ids.length) return false;
        return true;
    };

    const reload = async () => {
        setBusy(true);
        setError('');
        try {
            const [c, a, current] = await Promise.all([service.getAutoSwitchConfig(), listAccounts(), getCurrentAccount()]);
            setDraft(c);
            draftRef.current = c;
            draftRevisionRef.current++;
            setAccounts(a);
            setCurrentId(current?.id || null);
        } catch {
            setError(t('auto_switch.load_failed'));
        } finally {
            setBusy(false);
        }
    };

    useEffect(() => {
        liveRef.current = true;
        void reload();
        return () => {
            liveRef.current = false;
            if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        };
    }, []);

    const performSave = async (targetConfig: AutoSwitchConfig) => {
        const eligibleIds = eligibleAccounts.map(a => a.id);
        const filteredCandidateIds = targetConfig.candidate_account_ids.filter(id => eligibleIds.includes(id));
        const finalConfig = { ...targetConfig, candidate_account_ids: filteredCandidateIds };

        if (!isConfigValid(finalConfig)) return;

        const revision = draftRevisionRef.current;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        setSaveState('saving');
        setError('');
        // Keep backend writes in edit order; an older response must not replace
        // newer edits while the settings panels remain mounted.
        const write = saveQueueRef.current.then(() => service.setAutoSwitchConfig(finalConfig));
        saveQueueRef.current = write.then(() => {}, () => {});
        try {
            const savedConfig = await write;
            if (!liveRef.current || revision !== draftRevisionRef.current) return;
            draftRef.current = savedConfig;
            setDraft(savedConfig);
            setSaveState('saved');
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            saveTimerRef.current = setTimeout(() => {
                setSaveState('idle');
            }, 2500);
        } catch (e) {
            if (!liveRef.current || revision !== draftRevisionRef.current) return;
            setError(t('auto_switch.save_failed', { error: String(e) }));
            setSaveState('idle');
        }
    };

    const patchAndSave = (patch: Partial<AutoSwitchConfig>) => {
        if (!draftRef.current) return;
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        let next = { ...draftRef.current, ...patch };
        if (patch.enabled && (!next.candidate_account_ids || next.candidate_account_ids.length === 0)) {
            next.candidate_account_ids = eligibleAccounts.map(a => a.id);
        }
        setDraft(next);
        draftRef.current = next;
        draftRevisionRef.current++;
        setSaveState('idle');
        if (isConfigValid(next)) {
            void performSave(next);
        }
    };

    const handleNumberChange = (field: 'reserve_percentage' | 'candidate_min_percentage', val: number) => {
        if (!draftRef.current) return;
        const next = { ...draftRef.current, [field]: val };
        setDraft(next);
        draftRef.current = next;
        draftRevisionRef.current++;
        setSaveState('idle');

        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = setTimeout(() => {
            if (isConfigValid(next)) {
                void performSave(next);
            }
        }, 500);
    };

    const handleNumberBlur = () => {
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        if (draftRef.current && isConfigValid(draftRef.current)) {
            void performSave(draftRef.current);
        }
    };

    if (!draft) return (
        <div className="panel flex items-center justify-between gap-3 px-4 py-3">
            {error ? <p role="alert" className="text-sm text-bad-text">{error}</p> : <p className="text-sm text-muted">{t('common.loading')}</p>}
            {!busy && <button type="button" onClick={() => void reload()} className="btn">{t('common.retry')}</button>}
        </div>
    );

    const target = draft.target === 'all' ? 'app' : draft.target;
    const model = draft.monitored_model || 'all';
    const reserveError = draft.reserve_percentage < 1 || draft.reserve_percentage > 98;
    const candidateError = draft.candidate_min_percentage <= draft.reserve_percentage || draft.candidate_min_percentage > 100;
    const numberRow = (id: string, field: 'reserve_percentage' | 'candidate_min_percentage', title: string, hint: string, invalid: string | false, min: number, max: number): ReactNode => (
        <SettingRow title={title} descriptionId={`${id}-hint`} description={invalid ? <span className="text-bad-text">{invalid}</span> : hint}>
            <label className="flex items-center gap-1.5 text-xs text-muted">
                <input
                    id={id}
                    type="number"
                    aria-label={title}
                    aria-describedby={`${id}-hint`}
                    aria-invalid={Boolean(invalid)}
                    min={min}
                    max={max}
                    step={1}
                    disabled={busy}
                    value={draft[field]}
                    className="field w-16 text-right aria-[invalid=true]:border-bad"
                    onChange={event => handleNumberChange(field, Number(event.target.value))}
                    onBlur={handleNumberBlur}
                />%
            </label>
        </SettingRow>
    );

    return (
        <>
            <SettingPanel>
                <SettingRow title={t('auto_switch.enable')} description={t('auto_switch.description')} descriptionId="auto-switch-hint">
                    <span role="status" className="text-xs text-muted">{saveState !== 'idle' && t(saveState === 'saving' ? 'auto_switch.saving' : 'auto_switch.auto_saved')}</span>
                    <Switch label={t('auto_switch.enable')} describedBy="auto-switch-hint" checked={draft.enabled} disabled={busy} onChange={enabled => patchAndSave({ enabled })} />
                </SettingRow>
                {error && <p role="alert" className="px-4 py-2.5 text-sm text-bad-text">{error}</p>}
                {statusError && <p role="alert" className="px-4 py-2.5 text-sm text-bad-text">{t(`auto_switch.${statusError}`)}</p>}
                {status && status.phase !== 'disabled' && <div className="px-4 py-3"><StatusBody status={status} /></div>}
                <Choice
                    legend={t('auto_switch.mode')}
                    name="auto-switch-mode"
                    options={(['wait', 'stop'] as const).map(mode => ({ value: mode, label: t(`auto_switch.mode_${mode}`), description: t(`auto_switch.${mode}_instructions`) }))}
                    value={draft.mode}
                    disabled={busy}
                    onChange={mode => patchAndSave({ mode })}
                />
                {numberRow('auto-switch-reserve', 'reserve_percentage', t('auto_switch.reserve'), t('auto_switch.reserve_hint'), reserveError && t('auto_switch.reserve_range_error'), 1, 98)}
                {numberRow('auto-switch-candidate-min', 'candidate_min_percentage', t('auto_switch.candidate_min'), t('auto_switch.candidate_hint'), candidateError && t('auto_switch.candidate_min_error'), draft.reserve_percentage + 1, 100)}
                <SettingRow title={t('auto_switch.model')} description={t(`auto_switch.model_${model}_hint`)}>
                    <select id="auto-switch-model" aria-label={t('auto_switch.model')} className="field" disabled={busy} value={model} onChange={event => patchAndSave({ monitored_model: event.target.value })}>
                        {['all', 'gemini', 'claude'].map(value => <option key={value} value={value}>{t(`auto_switch.model_${value}`)}</option>)}
                    </select>
                </SettingRow>
                <SettingRow title={t('auto_switch.target')} description={t(`auto_switch.target_hint_${target}`)}>
                    <select id="auto-switch-target" aria-label={t('auto_switch.target')} className="field" disabled={busy} value={target} onChange={event => patchAndSave({ target: event.target.value as AutoSwitchTarget })}>
                        {['app', 'app_cli', 'ide', 'vscode'].map(value => <option key={value} value={value}>{t(`auto_switch.target_${value}`)}</option>)}
                    </select>
                </SettingRow>
            </SettingPanel>
            <SettingPanel title={t('auto_switch.accounts')}>
                <Choice
                    legend={t('auto_switch.strategy_title')}
                    name="auto-switch-strategy"
                    options={(['priority', 'round_robin'] as const).map(strategy => ({ value: strategy, label: t(`auto_switch.strategy_${strategy}`), description: t(`auto_switch.strategy_${strategy}_desc`) }))}
                    value={draft.strategy || 'priority'}
                    disabled={busy}
                    onChange={strategy => patchAndSave({ strategy })}
                />
                <div className="px-4 py-3">
                    <p className="text-xs text-muted">{t(eligibleAccounts.length ? 'auto_switch.accounts_hint' : 'auto_switch.no_accounts')}</p>
                    {draft.enabled && draft.candidate_account_ids.length === 0 && <p className="mt-1 text-xs text-bad-text">{t('auto_switch.no_candidate_error')}</p>}
                    <CandidateAccounts accounts={eligibleAccounts} selected={draft.candidate_account_ids} currentId={currentId} disabled={busy} onChange={candidate_account_ids => patchAndSave({ candidate_account_ids })} />
                </div>
            </SettingPanel>
            <p className="mt-3 text-xs text-muted">{t('auto_switch.safety_note')}</p>
        </>
    );
}
