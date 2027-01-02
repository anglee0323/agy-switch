import { useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { useTranslation } from 'react-i18next';
import { useConfigPatch } from '../../hooks/useConfigPatch';
import { useConfigStore } from '../../stores/useConfigStore';
import { request } from '../../utils/request';
import { showToast } from '../common/ToastContainer';
import { SettingPanel, SettingRow } from '../ui/SettingRow';
import NetworkSettings from './NetworkSettings';

const EXECUTABLES = [['antigravity_executable', 'app_label'], ['antigravity_ide_executable', 'ide_label']] as const;

export default function AdvancedSettings() {
    const { t } = useTranslation();
    const config = useConfigStore(state => state.config);
    const save = useConfigPatch();
    const [dataDirectory, setDataDirectory] = useState('~/.antigravity_tools');
    useEffect(() => { request<string>('get_data_dir_path').then(setDataDirectory).catch(() => {}); }, []);

    const openDataFolder = () => request('open_data_folder').catch(error => showToast(t('local_settings.open_failed', { error: String(error) }), 'error'));
    const chooseExecutable = async (field: typeof EXECUTABLES[number][0]) => {
        try {
            const selected = await open({ multiple: false, directory: false, title: t('local_settings.choose_executable') });
            if (typeof selected === 'string') await save({ [field]: selected });
        } catch (error) {
            showToast(t('local_settings.save_failed', { error: String(error) }), 'error');
        }
    };

    return (
        <SettingPanel>
            <NetworkSettings />
            <SettingRow title={t('local_settings.data_directory')} description={<>{t('local_settings.data_directory_desc')}<br /><span className="select-text break-all">{dataDirectory}</span></>}>
                <button type="button" className="btn" onClick={() => void openDataFolder()}>{t('local_settings.open_directory')}</button>
            </SettingRow>
            {EXECUTABLES.map(([field, label]) => (
                <SettingRow key={field} title={t(`local_settings.${label}`)} description={<span className="select-text break-all">{config?.[field] || t('local_settings.automatic_detection')}</span>}>
                    {config?.[field] && <button type="button" className="btn btn-ghost" onClick={() => void save({ [field]: undefined })}>{t('local_settings.reset_detection')}</button>}
                    <button type="button" className="btn" disabled={!config} aria-label={t('local_settings.change_path', { name: t(`local_settings.${label}`) })} onClick={() => void chooseExecutable(field)}>{t('local_settings.change')}</button>
                </SettingRow>
            ))}
        </SettingPanel>
    );
}
