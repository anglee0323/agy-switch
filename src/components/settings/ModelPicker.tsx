import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_PINNED_MODELS, getModelSortWeight } from '../../config/modelConfig';
import { useAccountStore } from '../../stores/useAccountStore';
import { getCanonicalModelDisplayName, getCanonicalModelKey, getCanonicalModelSublabel } from '../../utils/modelCategory';
import { showToast } from '../common/ToastContainer';
import Dialog from '../ui/Dialog';

/** Offered even before any account reports its models. */
const KNOWN_MODELS = [
    'gemini-pro-orchestrator', 'gemini-pro-orchestrator-argon',
    'gemini-4-carbon', 'gemini-4-argon', 'gemini-4-neon', 'gemini-4-hydrogen',
    'gemini-3.1-pro', 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3-flash',
    'gemini-3.1-flash-lite', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-3.1-flash-image',
    'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-sonnet-4-6', 'claude-opus-4-6-thinking',
    'gpt-oss-120b',
];
const GROUPS = ['gemini', 'claude', 'other'] as const;

function groupOf(id: string): typeof GROUPS[number] {
    if (/claude|opus|sonnet/i.test(id)) return 'claude';
    return /gemini|imagen/i.test(id) ? 'gemini' : 'other';
}

interface ModelPickerProps {
    selected: string[];
    onChange: (change: (selected: string[]) => string[]) => void;
    onClose: () => void;
}

export default function ModelPicker({ selected, onChange, onClose }: ModelPickerProps) {
    const { t } = useTranslation();
    const accounts = useAccountStore(state => state.accounts);
    const models = useMemo(() => {
        const reported = accounts.flatMap(account => (account.quota?.models || []).flatMap(model => model.name ? [getCanonicalModelKey(model.name)] : []));
        return [...new Set([...reported, ...KNOWN_MODELS, ...selected])]
            .map(id => ({ id, label: getCanonicalModelDisplayName(id), group: groupOf(id) }))
            .sort((a, b) => getModelSortWeight(a.id) - getModelSortWeight(b.id) || a.label.localeCompare(b.label));
    }, [accounts, selected]);
    const allSelected = models.every(model => selected.includes(model.id));

    const toggle = (id: string) => {
        if (selected.length === 1 && selected[0] === id) { showToast(t('model_display.empty_tip'), 'warning'); return; }
        onChange(saved => {
            const next = saved.includes(id) ? saved.filter(model => model !== id) : [...saved, id];
            return next.length ? next : saved;
        });
    };

    return (
        <Dialog
            title={t('model_display.title')}
            titleId="model-picker-title"
            className="max-w-xl"
            onClose={onClose}
            footer={<>
                <button type="button" className="btn btn-ghost mr-auto" onClick={() => onChange(() => DEFAULT_PINNED_MODELS)}>{t('model_display.reset_default')}</button>
                <button type="button" className="btn" onClick={() => onChange(() => allSelected ? [DEFAULT_PINNED_MODELS[0]] : models.map(model => model.id))}>
                    {t(allSelected ? 'model_display.deselect_all' : 'model_display.select_all')}
                </button>
                <button type="button" className="btn btn-primary" data-autofocus onClick={onClose}>{t('common.done')}</button>
            </>}
        >
            <p className="text-xs text-muted">{t('model_display.hint')}</p>
            {GROUPS.map(group => (
                <fieldset key={group} className="mt-3">
                    <legend className="mb-1 text-xs text-muted">{t(`model_display.group_${group}`)}</legend>
                    <div className="grid gap-x-5 sm:grid-cols-2">
                        {models.filter(model => model.group === group).map(model => {
                            const tiers = getCanonicalModelSublabel(model.id, names => t('model_display.shared_pool', { tiers: names }));
                            return (
                                <label key={model.id} className="flex cursor-pointer items-start gap-2.5 rounded-md py-1.5">
                                    <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-accent" checked={selected.includes(model.id)} onChange={() => toggle(model.id)} />
                                    <span className="min-w-0">
                                        <span className="block text-sm">{model.label}</span>
                                        {tiers && <span className="block text-xs text-muted">{tiers}</span>}
                                    </span>
                                </label>
                            );
                        })}
                    </div>
                </fieldset>
            ))}
        </Dialog>
    );
}
