import { useLocation, useNavigate } from 'react-router';
import { PageHead, Tabs } from '../ui.tsx';
import { PublishingLockBanner, usePublishingLock } from '../lock.tsx';
import { Listings } from './Listings.tsx';
import { Publishing } from './Publishing.tsx';
import { Live } from './Live.tsx';

/**
 * Listings & posting: the old Marketplace listings and Publishing status screens as one page (owner, 2026-12-26), with
 * the lock banner once instead of twice. Both old addresses still open it, each on its own tab.
 * The Live tab (owner, 2026-12-30) shows what is up on every platform.
 */
export function Selling() {
  const path = useLocation().pathname;
  const tab = path.startsWith('/publishing') ? 'post' : path.startsWith('/live') ? 'live' : 'text';
  const go = useNavigate();
  const lock = usePublishingLock();
  return (
    <div className="page">
      <PageHead page="/listings" />
      <PublishingLockBanner lock={lock} />
      <Tabs value={tab} onChange={(t) => go(t === 'post' ? '/publishing' : t === 'live' ? '/live' : '/listings')} tabs={[{ id: 'text', label: 'Listing text' }, { id: 'post', label: 'Posting' }, { id: 'live', label: 'Live' }]} />
      {tab === 'post' ? <Publishing lock={lock} /> : tab === 'live' ? <Live lock={lock} /> : <Listings />}
    </div>
  );
}
