import { useLocation, useNavigate } from 'react-router';
import { PageHead, Tabs } from '../ui.tsx';
import { PublishingLockBanner, usePublishingLock } from '../lock.tsx';
import { Listings } from './Listings.tsx';
import { Publishing } from './Publishing.tsx';

/**
 * Listings & posting: the old Marketplace listings and Publishing status screens as one page (owner, 2026-12-26), with
 * the lock banner once instead of twice. Both old addresses still open it, each on its own tab.
 */
export function Selling() {
  const posting = useLocation().pathname.startsWith('/publishing');
  const go = useNavigate();
  const lock = usePublishingLock();
  return (
    <div className="page">
      <PageHead page="/listings" />
      <PublishingLockBanner lock={lock} />
      <Tabs value={posting ? 'post' : 'text'} onChange={(t) => go(t === 'post' ? '/publishing' : '/listings')} tabs={[{ id: 'text', label: 'Listing text' }, { id: 'post', label: 'Posting' }]} />
      {posting ? <Publishing lock={lock} /> : <Listings />}
    </div>
  );
}
