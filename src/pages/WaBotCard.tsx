/* "WhatsApp bot replies" on the WhatsApp groups page: tick the groups the bot answers in (any number),
   how much it answers there and its own number. The bot posts ONLY in the ticked groups; every other
   group is only read. Saved in workspace_settings "wa_bot" (src/lib/waBot.ts) and checked by the server
   before every message it sends. */
import { useEffect, useMemo, useState } from 'react';
import { Badge, Btn, Card, Icon } from '../components/ui';
import { toast } from '../components/overlays/toast';
import { date } from '../lib/format';
import { isSupabase } from '../lib/supabase';
import { REPLY_MODES, type BotSettings, type ReplyMode } from '../lib/waBot';
import { loadBot, saveBot, type WaGroup } from '../lib/waGroups';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export function WaBotCard({ groups, onSaved }: { groups: WaGroup[]; onSaved: () => void }) {
  const [saved, setSaved] = useState<BotSettings | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<ReplyMode>('questions');
  const [number, setNumber] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const take = (s: BotSettings) => { setSaved(s); setPicked(s.groups); setMode(s.mode); setNumber(s.number); };
  useEffect(() => { loadBot().then(take, (e: Error) => setErr(e.message)); }, []);

  // groups ticked earlier that the channel no longer lists stay visible, so they can be unticked
  const rows = useMemo(() => {
    const list = groups.map((g) => ({ jid: g.jid, name: g.name, marked: g.marked }));
    (saved?.groups || []).forEach((j) => { if (!list.some((g) => g.jid === j)) list.push({ jid: j, name: 'Group not on the channel now', marked: false }); });
    return list.sort((a, b) => Number(picked.includes(b.jid)) - Number(picked.includes(a.jid)) || a.name.localeCompare(b.name));
  }, [groups, saved, picked]);
  const shown = q.trim() ? rows.filter((g) => (g.name + ' ' + g.jid).toLowerCase().includes(q.trim().toLowerCase())) : rows;
  const names = (saved?.groups || []).map((j) => groups.find((g) => g.jid === j)?.name || j);
  const dirty = !!saved && (!same(picked, saved.groups) || mode !== saved.mode || number.replace(/\D/g, '') !== saved.number);

  const tick = (jid: string, on: boolean) => setPicked((p) => (on ? [...new Set([...p, jid])] : p.filter((x) => x !== jid)));
  const save = async (groupsToSave = picked) => {
    setBusy(true);
    try {
      const s = await saveBot({ groups: groupsToSave, mode, number });
      take(s);
      toast(s.groups.length ? 'The bot answers in ' + s.groups.length + (s.groups.length === 1 ? ' group' : ' groups') : 'The bot is off', s.groups.length ? 'Only in the ticked groups. Every other group is only read.' : 'It posts in no group now.', 'success');
      onSaved();
    } catch (e) { toast('Not saved', (e as Error).message, 'error'); } finally { setBusy(false); }
  };

  return (
    <Card cls="wb-card" title={<span className="row" style={{ gap: 8 }}><Icon name="whatsapp" size={18} />WhatsApp bot replies</span>}
      sub="The bot answers questions from the live fleet data, the same way as the WhatsApp assistant, but only in the groups you tick here. It never posts in any other group."
      actions={saved ? (saved.groups.length ? <Badge tone="green">On · {saved.groups.length} {saved.groups.length === 1 ? 'group' : 'groups'}</Badge> : <Badge tone="gray">Off · posts in no group</Badge>) : null}
      foot={isSupabase ? (
        <>
          <span className="faint small">{saved?.at ? 'Saved ' + date(saved.at, true) + (saved.by ? ' by ' + saved.by : '') : 'Not set yet: the bot posts in no group.'}</span>
          <span className="row" style={{ gap: 8 }}>
            {saved?.groups.length ? <Btn disabled={busy} onClick={() => void save([])}>Turn off everywhere</Btn> : null}
            {dirty ? <Btn disabled={busy} onClick={() => saved && take(saved)}>Undo</Btn> : null}
            <Btn cls="primary" icon="check" disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Btn>
          </span>
        </>
      ) : null}>
      {!isSupabase ? <div className="wg-warn"><Icon name="info" size={16} /><span><b>Needs the Supabase database.</b> In demo mode the bot posts in no group.</span></div> : null}
      {err ? <div className="wg-warn"><Icon name="alert" size={16} /><span>Could not load the bot settings: {err}</span></div> : null}
      {saved?.groups.length ? <div className="wb-now small">Answering now in: <b>{names.join(', ')}</b></div> : null}
      <div className="wb-grid">
        <div className="field">
          <label>Groups the bot answers in <span className="faint">({picked.length} ticked)</span></label>
          {rows.length > 6 ? <input className="input sm" placeholder="Find a group…" value={q} onChange={(e) => setQ(e.target.value)} /> : null}
          <div className="wb-list">
            {shown.length ? shown.map((g) => (
              <label key={g.jid} className={'wb-group' + (picked.includes(g.jid) ? ' on' : '')}>
                <input type="checkbox" checked={picked.includes(g.jid)} disabled={!isSupabase || busy} onChange={(e) => tick(g.jid, e.target.checked)} />
                <span className="wg-name"><b>{g.name}</b><span className="faint mono">{g.jid}</span></span>
                {picked.includes(g.jid) && !g.marked ? <Badge tone="amber" nodot>will be read too</Badge> : null}
              </label>
            )) : <div className="faint small">{rows.length ? 'No group matches.' : 'No groups yet: press Refresh groups.'}</div>}
          </div>
          <span className="hint">A ticked group is also marked as read, because the bot can only answer messages it reads.</span>
        </div>
        <div className="wb-side">
          <div className="field">
            <label>When it answers</label>
            <div className="wb-modes">
              {REPLY_MODES.map((m) => (
                <label key={m.id} className={'wb-mode' + (mode === m.id ? ' on' : '')}>
                  <input type="radio" name="wb-mode" checked={mode === m.id} disabled={!isSupabase || busy} onChange={() => setMode(m.id)} />
                  <span><b>{m.label}</b><span className="faint small">{m.hint}</span></span>
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="wb-number">Bot number or mention ID <span className="faint">(optional)</span></label>
            <input id="wb-number" className="input sm" inputMode="tel" placeholder="e.g. 447752229541" value={number} disabled={!isSupabase || busy} onChange={(e) => setNumber(e.target.value)} />
            <span className="hint">The digits shown after "@" when someone @mentions the bot in a group (WhatsApp often shows an ID instead of the phone number). Then such a mention counts as asking the bot.</span>
          </div>
        </div>
      </div>
    </Card>
  );
}
