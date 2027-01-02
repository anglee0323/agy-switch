import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfigStore } from '../../stores/useConfigStore';
import type { AppConfig } from '../../types/config';
import { SettingRow } from '../ui/SettingRow';

type Network = NonNullable<AppConfig['network']>;

const sameNetwork = (left: Network, right: Network) => left.proxy_mode === right.proxy_mode
    && (left.proxy_mode !== 'manual' || left.proxy_url.trim() === right.proxy_url.trim());

function validAddress(value: string) {
    try {
        const address = new URL(value);
        return ['http:', 'https:', 'socks5:', 'socks5h:'].includes(address.protocol)
            && Boolean(address.hostname) && !address.username && !address.password;
    } catch { return false; }
}

export default function NetworkSettings() {
    const { t } = useTranslation();
    const { config, patchConfig } = useConfigStore();
    const [mode, setMode] = useState<Network['proxy_mode']>('system');
    const [url, setUrl] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const persisted = useRef<Network | null>(null);
    const live = useRef(true);
    const revision = useRef(0);
    const draft = useRef<Network>({ proxy_mode: 'system', proxy_url: '' });
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pending = useRef(0);
    useEffect(() => {
        if (!config) return;
        const next = config.network || { proxy_mode: 'system', proxy_url: '' };
        const unchanged = pending.current === 0 && (!persisted.current || sameNetwork(draft.current, persisted.current));
        persisted.current = next;
        if (!unchanged) return;
        draft.current = next;
        setMode(draft.current.proxy_mode);
        setUrl(draft.current.proxy_url);
    }, [config]);
    useEffect(() => {
        live.current = true;
        return () => { live.current = false; if (timer.current) clearTimeout(timer.current); };
    }, []);
    const save = async () => {
        if (timer.current) clearTimeout(timer.current);
        const next = { ...draft.current, proxy_url: draft.current.proxy_mode === 'manual' ? draft.current.proxy_url.trim() : '' };
        if (next.proxy_mode === 'manual' && !validAddress(next.proxy_url)) {
            setError(t('network.invalid_address'));
            return;
        }
        const edit = revision.current;
        // Older responses never replace a newer proxy draft.
        setSaving(true);
        setError('');
        pending.current++;
        try {
            await patchConfig(({ network }) => network?.proxy_mode === next.proxy_mode && network.proxy_url === next.proxy_url ? null : { network: next });
        } catch { if (live.current && edit === revision.current) setError(t('network.save_failed')); }
        finally { pending.current--; if (live.current && edit === revision.current) setSaving(false); }
    };
    const edit = (next: Network, delayed = false) => {
        if (timer.current) clearTimeout(timer.current);
        draft.current = next;
        revision.current++;
        setMode(next.proxy_mode);
        setUrl(next.proxy_url);
        setError('');
        setSaving(false);
        if (next.proxy_mode === 'manual' && !validAddress(next.proxy_url.trim())) return;
        if (delayed) timer.current = setTimeout(() => void save(), 500);
        else void save();
    };
    return (
        <SettingRow
            title={t('network.title')}
            description={t(mode === 'manual' ? 'network.manual_hint' : 'network.description')}
            below={<>
                {mode === 'manual' && (
                    <input
                        aria-label={t('network.address')}
                        aria-invalid={Boolean(error)}
                        value={url}
                        disabled={!config}
                        placeholder="http://127.0.0.1:7890"
                        className="field mt-2 w-full aria-[invalid=true]:border-bad"
                        onChange={event => edit({ ...draft.current, proxy_url: event.target.value }, true)}
                        onBlur={() => void save()}
                        onKeyDown={event => { if (event.key === 'Enter') void save(); }}
                    />
                )}
                {error && <p role="alert" className="mt-2 text-xs text-bad-text">{error}</p>}
            </>}
        >
            {saving && <span role="status" className="text-xs text-muted">{t('network.applying')}</span>}
            <select aria-label={t('network.mode')} className="field" value={mode} disabled={!config} onChange={event => edit({ ...draft.current, proxy_mode: event.target.value as typeof mode })}>
                {(['system', 'manual', 'direct'] as const).map(option => <option key={option} value={option}>{t(`network.${option}`)}</option>)}
            </select>
        </SettingRow>
    );
}
