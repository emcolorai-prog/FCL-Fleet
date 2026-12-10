/* AI assistant: questions answered from the workspace data (rules, no language model), the unified
   inbox (FCL WhatsApp ops groups) and the management brief preview. Port of App.pages.ai (pages-gov.js). */
import { useEffect, useRef, useState } from 'react';
import { Btn, Card, Empty, Icon, PageHead } from '../components/ui';
import { toast } from '../components/overlays/toast';
import { go } from '../app/nav';
import { ago, num } from '../lib/format';
import { setUi, update, useStore } from '../store/store';
import { openTrip, messageDriver } from '../actions/trips';
import { openVehicle } from '../actions/fleet';
import { openInvoice } from '../actions/biz';
import { openJob } from '../actions/ops';
import { answer, brief, cannedFor } from './admin/aiEngine';
import { WaPreview } from './admin/shared';
import type { InboxMsg } from '../data/types';

interface ChatMsg { role: 'user' | 'ai'; text?: string; src?: string[]; typing?: boolean }

const chat = (): ChatMsg[] => useStore.getState().ui.chat || [];

/** Asks a question: shows it with a typing indicator, then the answer after a short pause (as legacy). */
export function ask(q: string) {
  setUi({ chat: [...chat(), { role: 'user', text: q }, { role: 'ai', typing: true }] });
  setTimeout(() => {
    const { db, F } = useStore.getState();
    const r = answer(db, F, q);
    setUi({ chat: [...chat().filter((m) => !m.typing), { role: 'ai', text: r.a, src: r.src }] });
  }, 900 + Math.random() * 500);
}

function openLink(m: InboxMsg) {
  const id = m.link;
  const d = useStore.getState().db;
  update((x) => { const y = x.inbox.find((k) => k.id === m.id); if (y) y.read = true; });
  if (d.trips.some((t) => t.id === id)) openTrip(id);
  else if (d.vehicles.some((v) => v.plate === id)) openVehicle(id);
  else if (id.startsWith('INV')) openInvoice(id);
  else if (id.startsWith('JC')) openJob(id);
  else go('inventory');
}

function Inbox() {
  const inbox = useStore((s) => s.db.inbox);
  const F = useStore((s) => s.F);
  const fcl = useStore((s) => s.db.source === 'fcl') && !!F;
  return (
    <Card title="Unified inbox" sub={fcl ? 'FCL WhatsApp ops groups · latest 30' + (F?.whatsapp?.total ? ' of ' + num(F.whatsapp.total) : '') + ' messages' : 'Email + WhatsApp, auto-linked to the right record'}
      actions={inbox.length ? <button className="btn sm ghost" onClick={() => update((d) => d.inbox.forEach((m) => (m.read = true)), 'Inbox marked as read')}>Mark all read</button> : null}>
      {inbox.length ? <div className="inbox-scroll">{inbox.slice(0, 30).map((m) => (
        <div key={m.id} className="list-row" style={{ alignItems: 'flex-start', ...(m.read ? {} : { background: 'var(--brand-50)', margin: '0 -18px', padding: '11px 18px' }) }}>
          <span className={'tag ' + (m.ch === 'WhatsApp' ? 'tone-green' : 'tone-blue')}>{m.ch === 'WhatsApp' ? 'WA' : 'EMAIL'}</span>
          <div className="grow">
            <div className="row-between"><span className="strong small">{m.from}</span><span className="xs muted">{ago(m.time)}</span></div>
            <div className="small" style={{ marginTop: 2, lineHeight: 1.45 }}>{m.text}</div>
            <div className="row" style={{ marginTop: 6, gap: 6 }}>
              {m.link ? <button className="btn xs" onClick={() => openLink(m)}><Icon name="link" size={12} />{m.link}</button> : null}
              <button className="btn xs ghost" onClick={() => messageDriver(String(m.from).split(' · ').pop() || m.from, m.link)}>Reply</button>
            </div>
          </div>
        </div>
      ))}</div> : <Empty icon="mail" title="Inbox not connected" text="Connect email and WhatsApp to file every message against the right trip, truck or customer." sm actions={<button className="btn sm" onClick={() => go('integrations')}>Connect</button>} />}
    </Card>
  );
}

export function Ai() {
  const msgs: ChatMsg[] = useStore((s) => s.ui.chat) || [];
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const prefill = useStore((s) => s.ui.aiPrefill);
  const fcl = db.source === 'fcl' && !!F;
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { if (prefill) { setUi({ aiPrefill: null }); ask(prefill); } }, [prefill]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [msgs]);

  const send = () => { const v = q.trim(); if (v) { ask(v); setQ(''); } };

  return (
    <>
      <PageHead section="Intelligence" title="AI assistant" sub="Ask anything · unified inbox · daily briefs" actions={<Btn icon="refresh" onClick={() => setUi({ chat: [] })}>Clear conversation</Btn>} />
      <div className="grid g-main">
        <section className="card ai-chat-card">
          <div className="card-head">
            <div>
              <div className="card-title row"><Icon name="sparkles" size={18} style={{ color: 'var(--brand)' }} />Ask your business</div>
              <div className="card-sub">Grounded in your live data · answers cite their sources</div>
            </div>
          </div>
          <div className="card-body" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="chat" ref={box}>
              {msgs.length ? msgs.map((m, i) =>
                m.role === 'user' ? <div key={i} className="msg user">{m.text}</div>
                  : m.typing ? <div key={i} className="msg ai typing"><span /><span /><span /></div>
                    : (
                      <div key={i} className="msg ai">
                        {m.text}
                        {m.src ? <div className="src"><span className="xs muted" style={{ border: 0, background: 'none', padding: '2px 0' }}>Sources:</span>{m.src.map((s) => <span key={s}>{s}</span>)}</div> : null}
                      </div>
                    ),
              ) : (
                <div className="empty sm">
                  <div className="empty-ic" style={{ background: 'var(--brand-50)', color: 'var(--brand-700)' }}><Icon name="sparkles" size={24} /></div>
                  <h3>Ask your business anything</h3>
                  <p>{fcl ? 'Searches FCL trips, GPS, breakdowns, Finance, insurance, fines and WhatsApp ops groups. Answers always show their sources.' : 'Searches trips, LPOs, job cards, documents and messages in this workspace. Answers always show their sources.'}</p>
                </div>
              )}
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              {cannedFor(db, F).map((c) => <button key={c.q} className="chip" onClick={() => ask(c.q)}>{c.q}</button>)}
            </div>
            <div className="row">
              <div className="input-icon grow">
                <Icon name="sparkles" size={16} />
                <input id="ai-q" className="input" placeholder="e.g. Which trucks are at the border now?" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} />
              </div>
              <button className="btn primary" onClick={send} disabled={!q.trim()} title={q.trim() ? undefined : "Type a question first"}><Icon name="send" size={15} />Ask</button>
              <button className="icon-btn" title="Voice question" aria-label="Voice question" onClick={() => toast('Voice questions are not set up yet', 'English and Kiswahili voice input comes in a later phase', 'info')}><Icon name="message" size={18} /></button>
            </div>
            <div className="xs faint">Answers are worked out from the data in this workspace with fixed rules. No question leaves the browser.</div>
          </div>
        </section>
        <div className="stack">
          <Inbox />
          <Card title="Management brief preview" sub="Built from today's data · goes out at 06:00 once WhatsApp is connected">
            <WaPreview text={brief(db, F)} />
          </Card>
        </div>
      </div>
    </>
  );
}
