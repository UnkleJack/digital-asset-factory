import { useState } from 'react';
import { Link } from 'react-router';
import { useApi } from './api.ts';
import { Async, Modal } from './ui.tsx';
import { label } from './format.ts';

/**
 * The license a buyer gets, in a pop-up (owner, 2026-12-05: license info as a popup): the exact text that goes into
 * LICENSE.txt and the license page of the PDF, with the shop name and year filled in.
 */
export function LicenseButton({ tier = 'personal', className = 'small', children }: { tier?: string; className?: string; children?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{children ?? `Read the ${label(tier).toLowerCase()} license`}</button>
      {open && <LicenseModal tier={tier} onClose={() => setOpen(false)} />}
    </>
  );
}

function LicenseModal({ tier, onClose }: { tier: string; onClose: () => void }) {
  const st = useApi<{ text: string; unreviewedDraft: boolean }>(`/license/text?tier=${encodeURIComponent(tier)}`);
  return (
    <Modal title={`${label(tier)} license`} onClose={onClose} footer={<><Link className="btn" to="/settings?tab=licensing" onClick={onClose}>Edit the wording</Link><button className="primary" onClick={onClose}>Close</button></>}>
      <Async state={st}>{(d) => (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>This is what a buyer gets: the text in LICENSE.txt and on the license page at the end of the PDF. It is chosen per product ({label(tier).toLowerCase()} here).</p>
          {d.unreviewedDraft && <div className="banner warn">This is still the unreviewed draft wording. Read it and change it to what you want buyers to be allowed to do (Settings → Selling → License text).</div>}
          <pre className="license-text">{d.text}</pre>
        </>
      )}</Async>
    </Modal>
  );
}
