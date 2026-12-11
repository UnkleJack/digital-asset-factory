import { api, useApi } from './api.ts';
import { ActionButton, useToast } from './ui.tsx';

/** The master Publishing lock: whether the app is currently allowed to post, export or pull sales. */
export function usePublishingLock() {
  const st = useApi<{ locked: boolean }>('/publishing-lock', { poll: 15000 });
  return { locked: st.data?.locked ?? true, known: st.data !== null, reload: st.reload };
}

/** Banner for the top of every selling page. Locked is the default; unlocking takes a deliberate click and a confirmation. */
export function PublishingLockBanner({ lock, onChange }: { lock: ReturnType<typeof usePublishingLock>; onChange?: () => void }) {
  const toast = useToast();
  if (!lock.known) return null;
  const set = async (enabled: boolean) => {
    await api('/settings/marketplaces', { method: 'PATCH', body: { publishingEnabled: enabled } });
    toast(enabled ? 'Publishing unlocked' : 'Publishing locked');
    lock.reload();
    onChange?.();
  };
  return lock.locked ? (
    <div className="banner warn row" style={{ justifyContent: 'space-between', gap: 12 }}>
      <span><b>Publishing is LOCKED.</b> Nothing can be posted to a marketplace, exported as a package, or pulled from Gumroad until you unlock it. Making, checking and approving products still work.</span>
      <ActionButton className="small" confirm="Unlock publishing? Exports and posting will work again, and anything you approve can be sent out." onClick={() => set(true)}>Unlock publishing</ActionButton>
    </div>
  ) : (
    <div className="banner info row" style={{ justifyContent: 'space-between', gap: 12 }}>
      <span><b>Publishing is UNLOCKED.</b> Exports and posting are allowed. Lock it again whenever you want a safe state.</span>
      <ActionButton className="small" onClick={() => set(false)}>Lock publishing</ActionButton>
    </div>
  );
}
