import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import { useApi, usePagedApi } from '../api.ts';
import { CompactList } from '../compact.tsx';
import { QA_CHECKS, checkHelp } from '../explain.ts';
import { Async, Card, CheckList, ClearViewControls, Empty, PageHead, Pill, useClearView } from '../ui.tsx';
import { ago, label } from '../format.ts';

export function QaPage() {
  const [status, setStatus] = useState('failed');
  const runs = usePagedApi<any[]>(`/qa${status ? `?status=${status}` : ''}`, { poll: 8000 });
  const summary = useApi<any[]>('/qa/summary', { poll: 15000 });
  const [open, setOpen] = useState<string | null>(null);
  const view = useClearView<any>('qa', runs.data, (r) => r.started_at);
  return (
    <div className="page">
      <PageHead title="QA results" sub="Automatic checks on every version. Red blocks approval; yellow needs your OK." />
      <div className="grid g2">
        <Card title="Checks that fail most often">
          <Async state={summary}>{(list) => list.filter((r) => r.failed > 0).length === 0 ? <Empty title="No failures recorded" /> : (
            <table className="t"><thead><tr><th>Check</th><th>Severity</th><th className="right">Failed / run</th></tr></thead><tbody>{list.filter((r) => r.failed > 0).slice(0, 15).map((r) => <tr key={r.check_code + r.severity}><td title={checkHelp(r.check_code)?.what}>{checkHelp(r.check_code)?.name ?? label(r.check_code.replace(/:.*/, ''))}{r.check_code.includes(':') ? <span className="muted small"> ({r.check_code.split(':')[1]})</span> : null}</td><td><Pill value={r.severity === 'hard' ? 'failed' : 'pending'} text={r.severity === 'hard' ? 'Hard' : 'Warning'} /></td><td className="right">{r.failed} / {r.total}</td></tr>)}</tbody></table>
          )}</Async>
        </Card>
        <Card title="What each check means">
          <p className="small muted" style={{ marginTop: 0 }}>A check that <b>blocks</b> stops approval until it's fixed. One that <b>warns</b> is a yellow flag: look at it, then fix it or tick "I accept these warnings" in Batch approval. Hover a check anywhere in the app for this same explanation.</p>
          <CompactList total={Object.keys(QA_CHECKS).length} shown={Object.keys(QA_CHECKS).length} noun="checks" height={360}>
            <table className="t"><thead><tr><th>Check</th><th>Effect</th><th>What it checks · how to fix</th></tr></thead>
              <tbody>{Object.entries(QA_CHECKS).map(([code, h]) => (
                <tr key={code}><td><b>{h.name}</b></td><td><Pill value={h.effect === 'warns' ? 'pending' : 'failed'} text={h.effect} /></td><td className="small">{h.what} <span className="muted">Fix: {h.fix}</span></td></tr>
              ))}</tbody></table>
          </CompactList>
        </Card>
      </div>
      <Card title="Recent QA runs" actions={<select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter"><option value="failed">Failed</option><option value="passed_with_warnings">Passed with warnings</option><option value="passed">Passed</option><option value="">All</option></select>}>
        <Async state={runs}>{(list) => list.length === 0 ? <Empty title="Nothing to show" /> : (
          <CompactList total={runs.total == null ? null : runs.total - view.hiddenCount} shown={view.visible.length} onMore={runs.more} noun="QA runs" tools={<ClearViewControls view={view} noun="runs" />}>
          <table className="t">
            <thead><tr><th>Product</th><th>Version</th><th>Checks</th><th>Result</th><th>When</th></tr></thead>
            <tbody>{view.visible.map((r: any) => (
              <Fragment key={r.id}>
                <tr className="click" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <td><Link to={`/products/${r.product_id}`} onClick={(e) => e.stopPropagation()}>{r.title}</Link><div className="small muted">{label(r.product_type)}</div></td>
                  <td>v{r.version_no}</td>
                  <td className="small">{r.kind === 'release' ? 'Release' : 'Deliverable'}</td>
                  <td><Pill value={r.status} /> <span className="small muted">{r.hard_failures} hard · {r.warnings} warnings</span></td>
                  <td className="small">{ago(r.started_at)}</td>
                </tr>
                {open === r.id && <tr><td colSpan={5}><CheckList results={r.results} /></td></tr>}
              </Fragment>
            ))}</tbody>
          </table>
          </CompactList>
        )}</Async>
      </Card>
    </div>
  );
}
