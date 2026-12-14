/* The WhatsApp bot's reply settings, as chosen in the app (src/lib/waBot.ts), read on the server.
   Read fresh from workspace_settings for every send, so un-ticking a group stops replies at once. */
import { BOT_KEY, NO_BOT, readBotSettings, type BotSettings } from '../../src/lib/waBot';
import { supabaseAdmin } from '../fleet-chat/data';

export async function botSettings(): Promise<BotSettings> {
  const sb = supabaseAdmin();
  if (!sb) return NO_BOT; // demo mode: no database, so the bot posts nowhere
  const { data, error } = await sb.from('workspace_settings').select('value').eq('key', BOT_KEY).maybeSingle();
  if (error) { console.error('wa_bot settings', error.message); return NO_BOT; }
  return readBotSettings(data?.value);
}
