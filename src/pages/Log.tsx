import { useMemo, useState } from 'react';
import { LOG, TODO, type LogEntry } from '../buildlog';
import { Cipher, Enc } from '../ui';

const KIND: Record<LogEntry['kind'], string> = { fix: 'Fixed', ship: 'Shipped', open: 'Not proven' };
const day = (at: string) => new Date(at.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export default function Log() {
  const [show, setShow] = useState<'all' | LogEntry['kind']>('all');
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
          <p>What shipped, what broke, what got fixed, and what is not done. Newest first. Bugs go up here the same day they are found.</p></div>
      </div>
      <div className="bl-stats">
        <div><span>Bugs fixed</span><b>{n('fix')}</b></div>
        <div><span>Shipped</span><b>{n('ship')}</b></div>
        <div><span>Built, not proven</span><b>{n('open')}</b></div>
        <div><span>Still to do</span><b>{TODO.length}</b></div>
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
        <aside className="bl-todo">
          <div className="bl-th"><b>Not done yet</b><Enc n={6} dim group={0} /></div>
          <p className="small muted">If it is on this list, do not assume it works. It comes off when it has been used for real.</p>
          {TODO.map((t, i) => <div key={t.title} className="bl-td"><em>0{i + 1}</em><div><b>{t.title}</b><span>{t.state}</span></div></div>)}
          <p className="small muted" style={{ marginTop: 14 }}>Found something broken? Tell <a href="https://x.com/doewallets" target="_blank" rel="noreferrer">@doewallets</a>. It goes on this page.</p>
        </aside>
      </div>
    </div>
  );
}
