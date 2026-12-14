import { SaveStore, type StorageLike, SAVE_PREFIX, SYSTEM_SAVE_PREFIX, OPENING_SEEN_PREFIX } from './save';

const LIST = 'dqb.adventures.v1';
const valid = (s: unknown): s is string => typeof s === 'string' && /^a[0-9a-z]{6,24}$/.test(s);

export function qaSaveOptions(params: URLSearchParams): { reset: boolean; seed: string | null } {
  const qa = params.get('qa') === '1';
  return { reset: qa && params.get('fresh') === '1', seed: qa ? params.get('seed') : null };
}

/** Never overwrite a previous journey to replay the tutorial. The original
 * unscoped v4 slot remains selectable and is the only legacy migration target. */
export function adventures(storage: StorageLike | null, params: URLSearchParams) {
  const qa = params.get('qa') === '1';
  const listKey = qa ? LIST + '.qa' : LIST;
  const read = (): string[] => {
    try {
      const slots: unknown = JSON.parse(storage?.getItem(listKey) ?? '[]');
      return Array.isArray(slots) ? slots.filter(s => s === '' || valid(s)) : [];
    } catch { return []; }
  };
  const slots = Array.from(new Set([...read(), '']));
  const requested = params.get('slot');
  const active = requested === 'base' ? '' : valid(requested) ? requested : slots[0];
  if (!slots.includes(active)) slots.unshift(active);
  const select = (id: string) => {
    try { storage?.setItem(listKey, JSON.stringify([id, ...slots.filter(s=>s !== id)])); }
    catch { /* The URL still selects the slot for this session. */ }
  };
  if (requested !== null) select(active);
  const storeFor = (id: string) => {
    const suffix = (qa ? '.qa' : '') + (id ? '.' + id : '');
    return new SaveStore(storage, SAVE_PREFIX + suffix, SYSTEM_SAVE_PREFIX + suffix, OPENING_SEEN_PREFIX + suffix);
  };
  return {
    slots, active, store: storeFor(active), storeFor,
    get autoClimb():boolean {
      try { return storage?.getItem(listKey+'.autoClimb')!=='off'; } catch { return true; }
    },
    setAutoClimb(enabled:boolean) {
      try { storage?.setItem(listKey+'.autoClimb',enabled?'on':'off'); } catch { /* session only */ }
    },
    get body(): 'c001' | 'c002' {
      try { return storage?.getItem(listKey+'.body') === 'c002' ? 'c002' : 'c001'; }
      catch { return 'c001'; }
    },
    setBody(id:'c001'|'c002') {
      try { storage?.setItem(listKey+'.body', id); } catch { /* optional display preference */ }
    },
    create() {
      const id = 'a' + Date.now().toString(36);
      select(id);
      return id;
    },
  };
}
export type Adventures = ReturnType<typeof adventures>;
