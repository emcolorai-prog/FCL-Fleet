/* Where the WhatsApp bot answers, chosen in the app (WhatsApp groups → "WhatsApp bot replies" card) and
   kept in workspace_settings under the key "wa_bot". Shared by the page and the server.
   The bot posts ONLY in the groups listed here: every other group is only read (FCL rule, Hassan,
   10 Dec 2026). Nothing listed, or no database (demo mode): it posts nowhere. */

export const BOT_KEY = 'wa_bot';

/** How much the bot answers in its groups:
    questions  messages addressed to it ("bot …", "fcl …", "/ask …", an @mention of its number) and
               questions about the fleet ("T939 iko wapi?", "Which trucks are at Tunduma?")
    mention    only messages addressed to it
    all        every text message that gets no other reply */
export type ReplyMode = 'questions' | 'mention' | 'all';
export const REPLY_MODES: { id: ReplyMode; label: string; hint: string }[] = [
  { id: 'questions', label: 'Questions about the fleet', hint: 'Messages addressed to the bot, and questions that name a truck or ask about the fleet' },
  { id: 'mention', label: 'Only when asked by name', hint: 'Only messages that start with "bot", "fcl" or "/ask", or @mention the bot number' },
  { id: 'all', label: 'Every message', hint: 'Every text message in the group that gets no other reply' },
];

export interface BotSettings {
  /** Group ids (…@g.us) the bot answers in. */
  groups: string[];
  mode: ReplyMode;
  /** What appears after "@" when someone mentions the bot in a group, digits only: its phone number,
      or the ID WhatsApp now often shows instead (e.g. @204329076154427). "@<this>" counts as asking it. */
  number: string;
  by?: string; at?: string;
}

export const NO_BOT: BotSettings = { groups: [], mode: 'questions', number: '' };

/** A stored value, made safe to use (unknown modes, non-group ids and stray characters dropped). */
export function readBotSettings(v: unknown): BotSettings {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<BotSettings>;
  const groups = Array.isArray(o.groups) ? [...new Set(o.groups.map(String).filter((g) => /^[\w.-]+@g\.us$/.test(g)))] : [];
  const mode = REPLY_MODES.some((m) => m.id === o.mode) ? (o.mode as ReplyMode) : 'questions';
  return { groups, mode, number: String(o.number || '').replace(/\D/g, '').slice(0, 20), ...(o.by ? { by: String(o.by) } : {}), ...(o.at ? { at: String(o.at) } : {}) };
}
