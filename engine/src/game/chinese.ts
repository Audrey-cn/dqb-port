/**
 * The existing scene VMs consume textEn, en and credits.text. Prepare a
 * locale-specific view before parsing, retaining the original registry data
 * for English, fallbacks and level reloads. Only changed paths are copied.
 */
export function withChinese<T>(
  data: T,
  enabled = new URLSearchParams(globalThis.location?.search).get('lang') === 'zh',
): T {
  if (!enabled) return data;
  return localize(data) as T;
}

function localize(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) {
    let copy: unknown[] | undefined;
    for (let i = 0; i < value.length; i++) {
      const row = localize(value[i]);
      if (row !== value[i]) (copy ??= value.slice())[i] = row;
    }
    return copy ?? value;
  }
  const raw = value as Record<string, unknown>;
  let out: Record<string, unknown> | undefined;
  for (const key of Object.keys(raw)) {
    const child = raw[key];
    if (child === null || typeof child !== 'object') continue;
    const row = localize(child);
    if (row !== child) (out ??= { ...raw })[key] = row;
  }
  if (typeof raw.zh === 'string' && raw.zh.trim()) (out ??= { ...raw }).en = raw.zh;
  if (typeof raw.textZh === 'string' && raw.textZh.trim()) {
    if ('textEn' in raw) (out ??= { ...raw }).textEn = raw.textZh;
    else if ('text' in raw) (out ??= { ...raw }).text = raw.textZh;
  }
  return out ?? raw;
}
