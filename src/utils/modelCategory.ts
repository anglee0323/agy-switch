/** 模型名称归并与显示名（不依赖界面，可在 Node 中直接测试）。 */

/**
 * 标准化/折叠模型ID到统一主模型 Key（消除 High/Medium/Low 等多档位割裂）
 * 例如：
 * gemini-3.8-flash-high / medium / low -> gemini-3.8-flash
 * gemini-pro-agent / gemini-3.1-pro-high / low -> gemini-3.1-pro
 * gemini-3.5-flash-high / extra-low -> gemini-3.5-flash
 * claude-sonnet-4-6 / thinking -> claude-sonnet-4-6
 */
export function getCanonicalModelKey(rawId: string): string {
    const id = (rawId || '').toLowerCase().trim();
    if (!id) return '';

    // 1. 已知固定前缀/别名映射
    // Image variants must not collapse into a chat Flash/Pro family.
    if (id.includes('image') || id.startsWith('imagen')) {
        return 'gemini-3.1-flash-image';
    }
    if (id === 'gemini-pro-agent' || id.startsWith('gemini-3.1-pro') || id.startsWith('gemini-3-pro')) {
        return 'gemini-3.1-pro';
    }
    if (id.startsWith('gemini-4-carbon')) {
        return 'gemini-4-carbon';
    }
    if (id.startsWith('gemini-4-argon')) {
        return 'gemini-4-argon';
    }
    if (id.startsWith('gemini-4-hydrogen')) {
        return 'gemini-4-hydrogen';
    }
    if (id.startsWith('gemini-4-neon')) {
        return 'gemini-4-neon';
    }
    if (id.startsWith('gemini-pro-orchestrator')) {
        return id.includes('argon') || id.includes('g1-pro')
            ? 'gemini-pro-orchestrator-argon'
            : 'gemini-pro-orchestrator';
    }
    if (id.startsWith('gemini-3.8-flash-lite')) {
        return 'gemini-3.8-flash-lite';
    }
    if (id.startsWith('gemini-3.8-flash')) {
        return 'gemini-3.8-flash';
    }
    if (id.startsWith('gemini-3.7-flash')) {
        return 'gemini-3.7-flash';
    }
    if (id.startsWith('gemini-3.6-flash')) {
        return 'gemini-3.6-flash';
    }
    if (id.startsWith('gemini-3.5-flash-lite')) {
        return 'gemini-3.5-flash-lite';
    }
    if (id.startsWith('gemini-3.5-flash') || id === 'gemini-3-flash-agent') {
        return 'gemini-3.5-flash';
    }
    if (id === 'gemini-3-flash') {
        return 'gemini-3-flash';
    }
    if (id.startsWith('gemini-3.1-flash-lite')) {
        return 'gemini-3.1-flash-lite';
    }
    if (id.startsWith('gemini-2.5-pro')) {
        return 'gemini-2.5-pro';
    }
    if (id.startsWith('gemini-2.5-flash')) {
        return 'gemini-2.5-flash';
    }
    if (id.includes('claude') && id.includes('opus')) {
        if (id.includes('5-5') || id.includes('5.5')) return 'claude-opus-5-5';
        if (/claude-opus-5(?:$|[-.])/.test(id)) return 'claude-opus-5';
        return 'claude-opus-4-6-thinking';
    }
    if (id.includes('claude') && id.includes('sonnet')) {
        if (id.includes('5-5') || id.includes('5.5')) return 'claude-sonnet-5-5';
        if (/claude-sonnet-5(?:$|[-.])/.test(id)) return 'claude-sonnet-5';
        return 'claude-sonnet-4-6';
    }
    if (id.includes('gpt-oss')) {
        return 'gpt-oss-120b';
    }

    // 2. 动态剥离任何后缀：-high, -medium, -low, -extra-low, -xhigh, -tiered, -thinking, -disabled
    const stripped = id.replace(/-(high|medium|low|extra-low|xhigh|tiered|thinking|disabled)$/i, '').trim();
    return stripped || id;
}

/**
 * 获取主模型的规范友好显示名
 */
export function getCanonicalModelDisplayName(keyOrRawId: string): string {
    const canon = getCanonicalModelKey(keyOrRawId);
    const knownLabels: Record<string, string> = {
        'gemini-4-carbon': 'Gemini 4 Carbon',
        'gemini-4-argon': 'Gemini 4 Argon',
        'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
        'gemini-4-neon': 'Gemini 4 Neon',
        'gemini-3.8-flash': 'Gemini 3.8 Flash',
        'gemini-3.1-pro': 'Gemini 3.1 Pro',
        'gemini-3.7-flash': 'Gemini 3.7 Flash',
        'gemini-3.6-flash': 'Gemini 3.6 Flash',
        'gemini-3.5-flash': 'Gemini 3.5 Flash',
        'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
        'gemini-3.8-flash-lite': 'Gemini 3.8 Flash Lite',
        'gemini-3-flash': 'Gemini 3 Flash',
        'gemini-3.1-flash-lite': 'Gemini 3.1 Flash Lite',
        'gemini-2.5-pro': 'Gemini 2.5 Pro',
        'gemini-2.5-flash': 'Gemini 2.5 Flash',
        'gemini-3.1-flash-image': 'Gemini 3.1 Flash Image',
        'gemini-pro-orchestrator': 'Orchestrator (Carbon)',
        'gemini-pro-orchestrator-argon': 'Orchestrator (Argon)',
        'claude-sonnet-5-5': 'Claude Sonnet 5.5 (Thinking)',
        'claude-opus-5-5': 'Claude Opus 5.5 (Thinking)',
        'claude-sonnet-5': 'Claude Sonnet 5 (Thinking)',
        'claude-opus-5': 'Claude Opus 5 (Thinking)',
        'claude-sonnet-4-6': 'Claude Sonnet 4.6 (Thinking)',
        'claude-opus-4-6-thinking': 'Claude Opus 4.6 (Thinking)',
        'gpt-oss-120b': 'GPT-OSS 120B',
    };

    if (knownLabels[canon]) return knownLabels[canon];

    // 动态自适应格式化（针对未来未知的 Google / 其他模型）
    return canon
        .split('-')
        .map(part => {
            const p = part.toLowerCase();
            if (p === 'gpt') return 'GPT';
            if (p === 'oss') return 'OSS';
            if (p === 'pro') return 'Pro';
            if (p === 'flash') return 'Flash';
            if (p === 'lite') return 'Lite';
            if (p === 'image') return 'Image';
            return part.charAt(0).toUpperCase() + part.slice(1);
        })
        .join(' ');
}

/**
 * 获取主模型的档位归并提示（说明其包含哪些共享池档位）
 */
export function getCanonicalModelSublabel(keyOrRawId: string, format: (tiers: string) => string = tiers => `Shared quota pool: ${tiers}`): string | undefined {
    const canon = getCanonicalModelKey(keyOrRawId);
    switch (canon) {
        case 'gemini-4-carbon':
        case 'gemini-4-argon':
            return format('Low / Medium / High');
        case 'gemini-4-hydrogen':
            return format('Low / Medium / High / Extra');
        case 'gemini-4-neon':
            return format('High / XHigh');
        case 'gemini-3.8-flash':
            return format('High / Medium / Low');
        case 'gemini-3.1-pro':
            return format('Pro Agent / High / Low');
        case 'gemini-3.5-flash':
            return format('High / Low');
        case 'gemini-2.5-flash':
            return format('Flash / Lite / Think');
        default:
            return undefined;
    }
}
