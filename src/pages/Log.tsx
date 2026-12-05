import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { LOG, type LogEntry } from '../buildlog';
import { Cipher, Enc } from '../ui';

const KIND: Record<LogEntry['kind'], string> = { fix: 'Fixed', ship: 'Shipped', open: 'Not proven' };
const day = (at: string) => new Date(at.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

type Sug = { id: string; text: string; at: number; votes: number; state: 'open' | 'planned' | 'shipped'; mine: boolean };
type Sugs = { list: Sug[]; total: number };
const post = (url: string, body?: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })
  .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'That did not go through.'); return j as Sugs; });

/** What people have asked for, most wanted first. Anyone can add one or vote. */
function Suggestions({ onTotal }: { onTotal: (n: number) => void }) {
  const [data, setData] = useState<Sugs | null>(null), [text, setText] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const take = (d: Sugs) => { setData(d); onTotal(d.total); };
  useEffect(() => { api<Sugs>('/api/suggestions').then(take).catch(() => {}); }, []);
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setErr(''); setBusy(true);
    try { take(await post('/api/suggestions', { text })); setText(''); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const vote = (id: string) => post(`/api/suggestions/${id}/vote`).then(take).catch(() => {});
  return (
    <aside className="bl-todo">
      <div className="bl-th"><b>Community suggestions</b><Enc n={6} dim group={0} /></div>
      <p className="small muted">What should get built next? Add an idea or vote one up. The most wanted sit at the top.</p>
      <form className="bl-form" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={140} placeholder="One idea, one line" aria-label="Your suggestion" />
        <button className="btn sm" disabled={busy || text.trim().length < 8}>{busy ? '…' : 'Add'}</button>
      </form>
      {err && <p className="small" style={{ color: 'var(--red)', marginTop: 8 }}>{err}</p>}
      {data && !data.list.length && <p className="small muted" style={{ marginTop: 14 }}>Nothing yet. Yours would be the first.</p>}
      {data?.list.map((x) => (
        <div key={x.id} className="bl-sg">
          <button className={x.mine ? 'on' : ''} onClick={() => vote(x.id)} aria-label={x.mine ? 'Remove your vote' : 'Vote for this'}><i>▲</i>{x.votes}</button>
          <div><b>{x.text}</b>{x.state !== 'open' && <span className={x.state}>{x.state === 'planned' ? 'Planned' : 'Shipped'}</span>}</div>
        </div>
      ))}
      <p className="small muted" style={{ marginTop: 14 }}>Plain text only. Found a bug instead? Tell <a href="https://x.com/doewallets" target="_blank" rel="noreferrer">@doewallets</a> and it goes in the log.</p>
    </aside>
  );
}

export default function Log() {
  const [show, setShow] = useState<'all' | LogEntry['kind']>('all'), [asked, setAsked] = useState<number | null>(null);
  const n = (k: LogEntry['kind']) => LOG.filter((e) => e.kind === k).length;
  const days = useMemo(() => {
    const out: { day: string; items: (LogEntry & { no: number })[] }[] = [];
    LOG.forEach((e, i) => {
      if (show !== 'all' && e.kind !== show) return;
      const d = e.at.slice(0, 10), last = out[out.length - 1];
      const item = { ...e, no: LOG.length - i };
      if (last?.day === d) last.items.push(item); else out.push({ day: d, items: [item] });
    });
    return out;
  }, [show]);
  return (
    <div className="wrap page blog">
      <div className="page-head">
        <div><span className="label">Build log · everything on file</span><h1><Cipher text="Show the work" once /></h1>
          <p>What shipped, what broke, what got fixed, and what is not proven yet. Newest first. Bugs go up here the same day they are found.</p></div>
      </div>
      <div className="bl-stats">
        <div><span>Bugs fixed</span><b>{n('fix')}</b></div>
        <div><span>Shipped</span><b>{n('ship')}</b></div>
        <div><span>Built, not proven</span><b>{n('open')}</b></div>
        <div><span>Suggestions</span><b>{asked ?? '…'}</b></div>
      </div>
      <div className="bl-grid">
        <div>
          <div className="bl-tabs">
            {(['all', 'fix', 'ship', 'open'] as const).map((k) => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{k === 'all' ? 'Everything' : KIND[k]}<i>{k === 'all' ? LOG.length : n(k)}</i></button>)}
          </div>
          {days.map((d) => (
            <section key={d.day} className="bl-day">
              <h3><span>{day(d.day)}</span><em>{d.items.length} {d.items.length === 1 ? 'entry' : 'entries'}</em></h3>
              {d.items.map((e) => (
                <article key={e.no} className={`bl-e ${e.kind}`}>
                  <div className="bl-m"><em>N° {String(e.no).padStart(3, '0')}</em><time>{e.at.slice(11)} UTC</time></div>
                  <div><div className="bl-t"><u>{KIND[e.kind]}</u><b>{e.title}</b></div><p>{e.body}</p></div>
                </article>
              ))}
            </section>
          ))}
        </div>
        <Suggestions onTotal={setAsked} />
      </div>
    </div>
  );
}
