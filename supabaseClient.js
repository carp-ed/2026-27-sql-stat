import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const supabase = createClient(
  'https://oxvlecdgjeiqhucazotm.supabase.co',
  'sb_publishable_48HPI5sVRSnwQWlvrofF0g_HwRy3IGz'
);

export async function requireAuth() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) return session;

  const email = window.prompt('請輸入裁判系統登入 Email：');
  if (!email) return null;
  const password = window.prompt('請輸入密碼：');
  if (!password) return null;

  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    window.alert(`登入失敗：${error.message}`);
    return null;
  }
  return data.session;
}

const CATEGORIES = ['composition', 'presentation', 'skatingSkills'];

async function getEventById(eventId) {
  const { data, error } = await supabase.from('events').select('*').eq('event_id', eventId).maybeSingle();
  if (error) throw error;
  return data;
}

async function upsertEvent(name, factor) {
  const { data, error } = await supabase
    .from('events')
    .upsert({ event_name: name, pcs_factor: factor }, { onConflict: 'event_name' })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

async function getLegacyRows(filters = []) {
  const competitionFilter = filters.find(item => item.field === 'competition');
  const stnFilter = filters.find(item => item.field === 'stn');
  let query = supabase.from('events').select('*').order('event_name');
  if (competitionFilter) query = query.eq('event_name', String(competitionFilter.value));
  const { data: events, error } = await query;
  if (error) throw error;
  if (!events?.length) return [];

  let entriesQuery = supabase
    .from('skater_entries')
    .select('*')
    .in('event_id', events.map(event => event.event_id))
    .order('stn');
  if (stnFilter) entriesQuery = entriesQuery.eq('stn', Number(stnFilter.value));
  const { data: entries, error: entriesError } = await entriesQuery;
  if (entriesError) throw entriesError;
  if (!entries?.length) return [];

  const entryIds = entries.map(entry => entry.entry_id);
  const [elementsResult, pcsResult] = await Promise.all([
    supabase.from('official_elements').select('*').in('entry_id', entryIds).order('slot_index'),
    supabase.from('official_pcs').select('*').in('entry_id', entryIds)
  ]);
  if (elementsResult.error) throw elementsResult.error;
  if (pcsResult.error) throw pcsResult.error;

  return entries.map(entry => {
    const event = events.find(item => item.event_id === entry.event_id);
    const elements = (elementsResult.data || []).filter(item => item.entry_id === entry.entry_id);
    const pcs = (pcsResult.data || []).filter(item => item.entry_id === entry.entry_id);
    return {
      id: String(entry.entry_id),
      data: () => ({
        competition: event.event_name,
        stn: entry.stn,
        skater: entry.skater_name,
        noc: entry.noc,
        factor: Number(event.pcs_factor),
        official_tss: entry.official_tss,
        official_tes: entry.official_tes,
        official_pcs: entry.official_pcs,
        deductions: entry.deductions,
        planned_elements: elements.map(item => item.element_name),
        planned_info: elements.map(item => item.info),
        planned_falls: elements.map(item => item.fall),
        official_elements: elements.map(item => ({
          num: item.slot_index,
          name: item.element_name,
          bv: item.base_value,
          goe: item.panel_goe,
          judges: Object.values(item.judges_goe || {}).map(Number)
        })),
        official_pcs: Object.fromEntries(CATEGORIES.map(category => {
          const item = pcs.find(value => value.category === category);
          return [category, Object.values(item?.judges_scores || {}).map(Number)];
        }))
      })
    };
  });
}

async function setDoc(target, payload) {
  const { data: entry, error: entryError } = await supabase
    .from('skater_entries')
    .select('*')
    .eq('entry_id', Number(target.id))
    .maybeSingle();
  if (entryError) throw entryError;

  let eventName = payload.competition;
  let factor = payload.factor;
  if (!eventName && entry) {
    const event = await getEventById(entry.event_id);
    eventName = event?.event_name;
    factor = event?.pcs_factor;
  }
  if (!eventName) throw new Error('competition/event_name is required');

  const event = await upsertEvent(eventName, Number(factor) || 1.33);
  const officialPcs = typeof payload.official_pcs === 'number'
    ? payload.official_pcs
    : payload.official_pcs?.panel_score;
  const updates = {
    event_id: event.event_id,
    stn: payload.stn === '' || payload.stn == null ? null : parseInt(payload.stn, 10),
    skater_name: payload.skater || payload.name || entry?.skater_name,
    noc: payload.noc || null
  };
  if (payload.official_tss != null) updates.official_tss = payload.official_tss;
  if (payload.official_tes != null) updates.official_tes = payload.official_tes;
  if (Number.isFinite(Number(officialPcs))) updates.official_pcs = Number(officialPcs);
  if (payload.deductions != null) updates.deductions = payload.deductions;

  const { data: savedEntry, error } = await supabase
    .from('skater_entries')
    .update(updates)
    .eq('entry_id', Number(target.id))
    .select('*')
    .single();
  if (error) throw error;

  if (Array.isArray(payload.planned_elements) || Array.isArray(payload.official_elements)) {
    const rows = Array.from({ length: 16 }, (_, index) => {
      const parsed = payload.official_elements?.[index];
      return {
        entry_id: savedEntry.entry_id,
        slot_index: index + 1,
        element_name: parsed?.name ?? payload.planned_elements?.[index] ?? '',
        info: payload.planned_info?.[index] ?? '',
        fall: payload.planned_falls?.[index] ?? false,
        base_value: parsed?.bv ?? null,
        panel_goe: parsed?.goe ?? null,
        judges_goe: Object.fromEntries((parsed?.judges || []).map((score, judgeIndex) => [`J${judgeIndex + 1}`, score]))
      };
    });
    const { error: elementsError } = await supabase
      .from('official_elements')
      .upsert(rows, { onConflict: 'entry_id,slot_index' });
    if (elementsError) throw elementsError;
  }

  if (payload.official_pcs && typeof payload.official_pcs === 'object') {
    const rows = CATEGORIES.map(category => ({
      entry_id: savedEntry.entry_id,
      category,
      judges_scores: Object.fromEntries(
        (payload.official_pcs[category] || []).map((score, index) => [`J${index + 1}`, score])
      )
    }));
    const { error: pcsError } = await supabase
      .from('official_pcs')
      .upsert(rows, { onConflict: 'entry_id,category' });
    if (pcsError) throw pcsError;
  }
  return { id: String(savedEntry.entry_id) };
}

export const supabaseLegacy = {
  collection(_db, name) {
    if (name !== 'scores') throw new Error(`Unsupported Supabase collection: ${name}`);
    return { name };
  },
  doc(_db, _name, id) {
    return { id: String(id) };
  },
  query(collection, ...filters) {
    return { collection, filters };
  },
  where(field, operator, value) {
    if (operator !== '==') throw new Error(`Unsupported where operator: ${operator}`);
    return { field, value };
  },
  async getDocs(target) {
    const rows = await getLegacyRows(target?.filters || []);
    return { docs: rows, empty: rows.length === 0, forEach(callback) { rows.forEach(callback); } };
  },
  async setDoc(target, payload) {
    return setDoc(target, payload);
  },
  async addDoc(_target, payload) {
    const event = await upsertEvent(payload.competition, Number(payload.factor) || 1.33);
    const { data, error } = await supabase.from('skater_entries').insert({
      event_id: event.event_id,
      stn: payload.stn === '' || payload.stn == null ? null : parseInt(payload.stn, 10),
      skater_name: payload.skater,
      noc: payload.noc || null
    }).select('*').single();
    if (error) throw error;
    await setDoc({ id: String(data.entry_id) }, payload);
    return { id: String(data.entry_id) };
  },
  async deleteDoc(target) {
    const { error } = await supabase.from('skater_entries').delete().eq('entry_id', Number(target.id));
    if (error) throw error;
  },
  async deleteEvent(eventName) {
    const { data: event, error: lookupError } = await supabase
      .from('events')
      .select('event_id')
      .eq('event_name', eventName)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (!event) throw new Error(`Event not found: ${eventName}`);

    const { error } = await supabase.from('events').delete().eq('event_id', event.event_id);
    if (error) throw error;
  }
};
