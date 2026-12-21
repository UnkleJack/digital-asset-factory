import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi } from '../api.ts';
import { CompactList, CompactRow, useReveal } from '../compact.tsx';
import { Async, Card, PageHead, Pill, Tabs } from '../ui.tsx';
import { fmtDate, money } from '../format.ts';

/*
 * Catalog & checks (owner, 2026-12-21): the product catalog and the verification report, worked out from the
 * code and this computer's database every time the page opens. The same text, minus what only this computer
 * knows, is in docs/PRODUCT_CATALOG.md and docs/VERIFICATION_REPORT.md.
 */

const STATE_TEXT: Record<string, string> = { done: 'Done here', partly: 'Partly', never: 'Not yet' };
const STATE_PILL: Record<string, string> = { done: 'passed', partly: 'passed_with_warnings', never: 'failed' };

function Catalog() {
  const st = useApi<any>('/catalog');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Async state={st}>
      {(c) => <CatalogBody c={c} q={q} setQ={setQ} open={open} setOpen={setOpen} />}
    </Async>
  );
}

function CatalogBody({ c, q, setQ, open, setOpen }: { c: any; q: string; setQ: (s: string) => void; open: string | null; setOpen: (s: string | null) => void }) {
  const needle = q.trim().toLowerCase();
  const match = (...s: string[]) => !needle || s.some((x) => x.toLowerCase().includes(needle));
  const products = useMemo(() => (c.products as any[]).filter((p) => match(p.title, p.typeName, p.category)), [c, needle]);
  const types = (c.types as any[]).filter((t) => match(t.name, t.id, t.category, t.description));
  const prod = useReveal(products, 50);
  const madeOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of c.products as any[]) m.set(p.productType, (m.get(p.productType) ?? 0) + 1);
    return m;
  }, [c]);
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <input type="search" placeholder="Find a product or type" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a product or type" />
        <span className="small muted">{c.counts.total} built-in types · {c.customTypes.length} of your own · {c.products.length} products made on this computer</span>
      </div>

      <Card title="Products you have made">
        <CompactList total={prod.total} shown={prod.shown.length} onMore={prod.more} noun="products">
          {prod.shown.map((p: any) => (
            <CompactRow
              key={p.id}
              main={<Link to={`/products/${p.id}`}>{p.title}</Link>}
              sub={<>{p.typeName} · {p.category} · made {fmtDate(p.createdAt, false)}{p.versionNo ? ` · version ${p.versionNo}` : ''}{p.listings.length ? ` · ${p.listings.map((l: any) => `${l.marketplace}: ${l.status.replace(/_/g, ' ')}`).join(', ')}` : ''}</>}
              actions={<><Pill value={p.versionStatus} /> {p.qaStatus && <Pill value={p.qaStatus} text={`QA ${p.qaStatus.replace(/_/g, ' ')}`} />}</>}
            />
          ))}
        </CompactList>
      </Card>

      <Card title="Product types">
        <p className="small muted">Pack rules for every type: a product joins a pack only after it passes QA, you approve it and you accept any warnings. Packs hold {c.packRules.minSize} to {c.packRules.targetSize} products, at most {c.packRules.maxSameTypePerCart} of one type. Every type can be listed on {c.platformRules.marketplaces.map((m: any) => m.label).join(', ')}.</p>
        <CompactList total={types.length + c.customTypes.length} shown={types.length + c.customTypes.length} noun="types" height={520}>
          {types.map((t: any) => {
            const here = c.pricesHere[t.id];
            return (
              <CompactRow
                key={t.id}
                main={<>{t.name} <span className="small muted">({t.id})</span></>}
                sub={<>{t.category} · {money(here)}{here !== t.priceCents ? ` here (built-in ${money(t.priceCents)})` : ''} · made here: {madeOf.get(t.id) ?? 0}{t.importOnly ? ' · from Imports only' : ''}</>}
                actions={<button className="small" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>{open === t.id ? 'Hide' : 'Details'}</button>}
              >
                {open === t.id && (
                  <div className="small" style={{ padding: '6px 0 10px' }}>
                    <p>{t.description}</p>
                    <p><b>Packs:</b> {t.pack.note}{t.pack.sharesPacksWith.length ? ` Shares packs with ${t.pack.sharesPacksWith.join(', ')}.` : ''} <b>Etsy AI disclosure:</b> {t.platforms.etsyAiDisclosure}.</p>
                    {t.settings.length > 0 && (
                      <table className="t">
                        <thead><tr><th>Setting</th><th>Default</th><th>Allowed</th><th>What it does</th></tr></thead>
                        <tbody>
                          {t.settings.map((s: any) => (
                            <tr key={s.key}>
                              <td><code>{s.key}</code></td>
                              <td>{s.dateDependent ? 'from the date' : s.defaultValue}</td>
                              <td>{[s.min !== null || s.max !== null ? `${s.min ?? '…'} to ${s.max ?? '…'}` : '', s.choices.length ? `${s.choices.join(', ')}${s.moreChoices ? ` +${s.moreChoices} more` : ''}` : ''].filter(Boolean).join('; ') || '—'}</td>
                              <td>{s.hint ?? '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </CompactRow>
            );
          })}
          {c.customTypes.map((t: any) => (
            <CompactRow key={t.id} main={<>{t.name} <span className="small muted">(your own type)</span></>} sub={<>{t.category} · made here: {madeOf.get(t.id) ?? 0} · {t.description}</>} />
          ))}
        </CompactList>
      </Card>
    </>
  );
}

function Checks({ title, items }: { title: string; items: any[] }) {
  const notYet = items.filter((i) => i.state !== 'done').length;
  return (
    <Card title={`${title} (${notYet ? `${notYet} not fully tested here` : 'all tested here'})`}>
      <table className="t">
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td>{i.label}</td>
              <td><Pill value={STATE_PILL[i.state]} text={STATE_TEXT[i.state]} /></td>
              <td className="small muted">{i.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Report() {
  const st = useApi<any>('/verification');
  return (
    <Async state={st}>
      {(r) => {
        const owner = r.drift.findings.filter((f: any) => f.ownerOnly);
        const rest = r.drift.findings.filter((f: any) => !f.ownerOnly);
        const line = (f: any, i: number) => (
          <li key={i}>
            <b>{f.doc}{f.line ? `:${f.line}` : ''}</b>: {f.code}.{f.line && f.says ? <span className="muted"> It says: "{f.says}"</span> : null}
          </li>
        );
        return (
          <>
            <Card title="Tests">
              <p>{r.tests.headline.replace(/`/g, "")}</p>
              {r.tests.record?.failures?.length > 0 && <ul className="small">{r.tests.record.failures.map((f: any, i: number) => <li key={i}>{f.file}: {f.name}</li>)}</ul>}
            </Card>
            <Card title={`Docs against the code (${r.drift.findings.length} finding${r.drift.findings.length === 1 ? '' : 's'})`}>
              <p className="small muted">Each check reads the true value from the code and compares what the docs say. A finding means they differ; it does not say which is right.</p>
              <table className="t">
                <thead><tr><th>Check</th><th>Looked at</th><th>Findings</th></tr></thead>
                <tbody>{r.drift.checks.map((c: any) => <tr key={c.id}><td>{c.title}</td><td>{c.looked}</td><td>{c.findings || 'none'}</td></tr>)}</tbody>
              </table>
              {owner.length > 0 && <><h3>Yours to decide (Constitution Articles 1 to 6)</h3><ul className="small">{owner.map(line)}</ul></>}
              {rest.length > 0 && <><h3>Everything else</h3><ul className="small">{rest.map(line)}</ul></>}
            </Card>
            <p className="small muted">What this computer has actually done, read from its own database just now.</p>
            <Checks title="Product types" items={r.machine.types} />
            <Checks title="AI providers" items={r.machine.ai} />
            <Checks title="Marketplaces" items={r.machine.marketplaces} />
            <Checks title="Backups and tests" items={r.machine.other} />
          </>
        );
      }}
    </Async>
  );
}

export function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'report' ? 'report' : 'catalog';
  return (
    <div className="page">
      <PageHead title="Catalog & checks" sub="Everything the factory can make and has made, and how well the docs and tests match the code. Worked out fresh each time this page opens." />
      <Tabs tabs={[{ id: 'catalog', label: 'Product catalog' }, { id: 'report', label: 'Verification report' }]} value={tab} onChange={(id) => setParams(id === 'report' ? { tab: 'report' } : {})} />
      {tab === 'catalog' ? <Catalog /> : <Report />}
    </div>
  );
}
