import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

export const SUPABASE_URL = 'https://oxvlecdgjeiqhucazotm.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_48HPI5sVRSnwQWlvrofF0g_HwRy3IGz';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export async function requireAuth() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) return session;

  const email = window.prompt('請輸入裁判系統登入 Email：');
  if (!email) return null;
  const password = window.prompt('請輸入密碼：');
  if (!password) return null;

  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password: password
  });

  if (error) {
    window.alert('登入失敗：' + error.message);
    return null;
  }
  return data.session;
}

const CATEGORIES = ['composition', 'presentation', 'skatingSkills'];

function legacyData(row, eventRow, officialElements = [], officialPcs = [], session = null, sessionElements = [], sessionPcs = []) {
  const officialStatsElements = Array.from({ length: 16 }, (_, index) => {
    const item = officialElements.find(value => value.slot_index === index + 1);
    if (!item?.judges_goe) return '';
    const values = Object.values(item.judges_goe).map(Number).filter(Number.isFinite);
    return values.join(',');
  });

  const officialStatsPcs = Object.fromEntries(CATEGORIES.map(category => {
    const item = officialPcs.find(value => value.category === category);
    const scores = Object.values(item?.judges_scores || {}).map(Number).filter(Number.isFinite);
    return [category, scores.join(',')];
  }));

  const elements = Array.from({ length: 16 }, (_, index) => {
    const own = sessionElements.find(item => item.slot_index === index + 1);
    const official = officialElements.find(item => item.slot_index === index + 1);
    return {
      id: index + 1,
      name: own?.my_element_name ?? official?.element_name ?? '',
      info: own?.my_info ?? official?.info ?? '',
      goe: own?.my_goe ?? null,
      fall: own?.my_fall ?? official?.fall ?? false
    };
  });

  const pcs = Object.fromEntries(CATEGORIES.map(category => {
    const item = sessionPcs.find(value => value.category === category);
    return [category, item ? Number(item.my_score).toFixed(2) : '0.00'];
  }));

  const pcsCriteria = Object.fromEntries(CATEGORIES.map(category => {
    const item = sessionPcs.find(value => value.category === category);
    return [category, Array.isArray(item?.sub_scores) ? item.sub_scores : []];
  }));

  const latestSessionMeta = session?.pcs_notes && typeof session.pcs_notes === 'object' ? session.pcs_notes : {};

  return {
    id: String(row.entry_id),
    legacy_doc_id: row.legacy_doc_id,
    competition: eventRow.event_name,
    stn: row.stn,
    skater: row.skater_name,
    noc: row.noc,
    factor: Number(eventRow.pcs_factor),
    official_tss: row.official_tss,
    official_tes: row.official_tes,
    official_pcs: row.official_pcs,
    deductions: row.deductions,
    planned_elements: officialElements.map(item => item.element_name).slice(0, 16),
    planned_info: officialElements.map(item => item.info).slice(0, 16),
    planned_falls: officialElements.map(item => item.fall).slice(0, 16),
    official_elements: officialElements.map(item => ({
      num: item.slot_index,
      name: item.element_name,
      bv: item.base_value,
      goe: item.panel_goe,
      judges: Object.values(item.judges_goe || {}).map(Number)
    })),
    official_pcs: Object.fromEntries(CATEGORIES.map(category => {
      const item = officialPcs.find(value => value.category === category);
      return [category, Object.values(item?.judges_scores || {}).map(Number)];
    })),
    official_stats: { elements: officialStatsElements, pcs: officialStatsPcs },
    elements,
    pcs,
    pcs_criteria: pcsCriteria,
    pcs_criteria_notes: latestSessionMeta.pcs_criteria_notes || {},
    manual_flags: latestSessionMeta.manual_flags || [],
    manual_notes: latestSessionMeta.manual_notes || [],
    lack_info_flags: latestSessionMeta.lack_info_flags || [],
    judge_comparison: latestSessionMeta.judge_comparison || null,
    timestamp: session?.created_at || null
  };
}

async function getEventByName(eventName) {
  const { data, error } = await supabase.from('events').select('*').eq('event_name', eventName).maybeSingle();
  if (error) throw error;
  return data;
}

async function getLegacyRows(filters = []) {
  const competitionFilter = filters.find(item => item.field === 'competition');
  let eventQuery = supabase.from('events').select('*').order('event_name');
  if (competitionFilter) eventQuery = eventQuery.eq('event_name', String(competitionFilter.value));
  const { data: events, error: eventError } = await eventQuery;
  if (eventError) throw eventError;
  if (!events?.length) return [];

  const eventIds = events.map(event => event.event_id);
  const { data: entries, error: entryError } = await supabase
    .from('skater_entries').select('*').in('event_id', eventIds).order('stn');
  if (entryError) throw entryError;
  if (!entries?.length) return [];

  const entryIds = entries.map(entry => entry.entry_id);
  const [elementsResult, pcsResult, sessionsResult] = await Promise.all([
    supabase.from('official_elements').select('*').in('entry_id', entryIds).order('slot_index'),
    supabase.from('official_pcs').select('*').in('entry_id', entryIds),
    supabase.from('judging_sessions').select('*').in('entry_id', entryIds).order('created_at', { ascending: false })
  ]);
  if (elementsResult.error) throw elementsResult.error;
  if (pcsResult.error) throw pcsResult.error;
  if (sessionsResult.error) throw sessionsResult.error;

  const sessions = sessionsResult.data || [];
  const sessionIds = sessions.map(session => session.session_id);
  const [sessionElementsResult, sessionPcsResult] = sessionIds.length
    ? await Promise.all([
        supabase.from('session_elements').select('*').in('session_id', sessionIds).order('slot_index'),
        supabase.from('session_pcs').select('*').in('session_id', sessionIds)
      ])
    : [{ data: [] }, { data: [] }];
  if (sessionElementsResult.error) throw sessionElementsResult.error;
  if (sessionPcsResult.error) throw sessionPcsResult.error;

  return entries.map(entry => {
    const event = events.find(item => item.event_id === entry.event_id);
    const officialElements = (elementsResult.data || []).filter(item => item.entry_id === entry.entry_id);
    const officialPcs = (pcsResult.data || []).filter(item => item.entry_id === entry.entry_id);
    const entrySessions = sessions.filter(item => item.entry_id === entry.entry_id);
    const latestSession = entrySessions[0] || null;
    const latestSessionIds = latestSession ? [latestSession.session_id] : [];
    const sessionElements = (sessionElementsResult.data || []).filter(item => latestSessionIds.includes(item.session_id));
    const sessionPcs = (sessionPcsResult.data || []).filter(item => latestSessionIds.includes(item.session_id));
    return {
      id: String(entry.entry_id),
      data: () => legacyData(entry, event, officialElements, officialPcs, latestSession, sessionElements, sessionPcs)
    };
  });
}

async function upsertEvent(name, factor = 1.33) {
  const existing = await getEventByName(name);
  if (existing) {
    const { data, error } = await supabase.from('events').update({ pcs_factor: factor }).eq('event_id', existing.event_id).select('*').single();
    if (error) throw error;
    return data;
  }
  const { data, error } = await supabase.from('events').insert({ event_name: name, pcs_factor: factor }).select('*').single();
  if (error) throw error;
  return data;
}

async function findEntry(entryId) {
  const { data, error } = await supabase.from('skater_entries').select('*').eq('entry_id', Number(entryId)).maybeSingle();
  if (error) throw error;
  return data;
}

async function setDoc(target, payload) {
  if (!target?.id) throw new Error('Invalid document target');
  let entry = await findEntry(target.id);
  let eventName = payload.competition;
  let factor = payload.factor;

  if (!eventName && entry) {
    const { data: event, error } = await supabase.from('events').select('event_name,pcs_factor').eq('event_id', entry.event_id).single();
    if (error) throw error;
    eventName = event?.event_name;
    factor = event?.pcs_factor;
  }
  if (!eventName) throw new Error('competition/event_name is required');
  const event = await upsertEvent(eventName, Number(factor) || 1.33);

  const stn = payload.stn === '' || payload.stn == null ? null : parseInt(payload.stn, 10);
  const name = payload.skater || payload.name;
  if (!name && !entry) throw new Error('skater name is required');

  if (!entry) {
    const { data, error } = await supabase.from('skater_entries').insert({
      event_id: event.event_id,
      legacy_doc_id: target.id,
      stn,
      skater_name: name,
      noc: payload.noc || null,
      official_tss: payload.official_tss ?? null,
      official_tes: payload.official_tes ?? null,
      official_pcs: payload.official_pcs ?? null,
      deductions: payload.deductions ?? 0
    }).select('*').single();
    if (error) throw error;
    entry = data;
  } else {
    const updates = { event_id: event.event_id, stn, skater_name: name || entry.skater_name, noc: payload.noc || null };
    if (payload.official_tss != null) updates.official_tss = payload.official_tss;
    if (payload.official_tes != null) updates.official_tes = payload.official_tes;
    if (payload.official_pcs != null) updates.official_pcs = payload.official_pcs;
    if (payload.deductions != null) updates.deductions = payload.deductions;
    const { data, error } = await supabase.from('skater_entries').update(updates).eq('entry_id', entry.entry_id).select('*').single();
    if (error) throw error;
    entry = data;
  }

  if (Array.isArray(payload.planned_elements) || Array.isArray(payload.official_elements)) {
    const officialRows = Array.from({ length: 16 }, (_, index) => {
      const parsed = Array.isArray(payload.official_elements) ? payload.official_elements[index] : null;
      const judges = parsed?.judges && typeof parsed.judges === 'object'
        ? Object.fromEntries(parsed.judges.map((score, judgeIndex) => [`J${judgeIndex + 1}`, score]))
        : {};
      return {
        entry_id: entry.entry_id,
        slot_index: index + 1,
        element_name: parsed?.name ?? payload.planned_elements?.[index] ?? '',
        info: payload.planned_info?.[index] ?? parsed?.info ?? '',
        fall: payload.planned_falls?.[index] ?? false,
        base_value: parsed?.bv ?? null,
        panel_goe: parsed?.goe ?? null,
        judges_goe: judges
      };
    });
    const { error } = await supabase.from('official_elements').upsert(officialRows, { onConflict: 'entry_id,slot_index' });
    if (error) throw error;
  }

  if (payload.official_pcs || payload.official_stats?.pcs) {
    const rows = CATEGORIES.map(category => {
      const scores = payload.official_pcs?.[category]
        || payload.official_stats?.pcs?.[category]?.split?.(',').map(Number).filter(Number.isFinite)
        || [];
      return {
        entry_id: entry.entry_id,
        category,
        panel_score: payload.official_pcs_panel?.[category] ?? null,
        judges_scores: Object.fromEntries(scores.map((score, index) => [`J${index + 1}`, score]))
      };
    });
    const { error } = await supabase.from('official_pcs').upsert(rows, { onConflict: 'entry_id,category' });
    if (error) throw error;
  }

  if (payload.elements || payload.pcs || payload.pcs_criteria || payload.manual_flags || payload.manual_notes) {
    const { data: existingSession } = await supabase
      .from('judging_sessions').select('*').eq('entry_id', entry.entry_id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    let session = payload._newSession ? null : existingSession;
    const pcsNotes = {
      pcs_criteria_notes: payload.pcs_criteria_notes || {},
      manual_flags: payload.manual_flags || [],
      manual_notes: payload.manual_notes || [],
      lack_info_flags: payload.lack_info_flags || [],
      judge_comparison: payload.judge_comparison || null
    };

    if (session) {
      const { error } = await supabase.from('judging_sessions').update({
        pcs_notes: pcsNotes,
        general_note: payload.general_note ?? session.general_note
      }).eq('session_id', session.session_id);
      if (error) throw error;
    } else {
      const { data, error } = await supabase.from('judging_sessions')
        .insert({ entry_id: entry.entry_id, session_type: 'PRACTICE', pcs_notes: pcsNotes }).select('*').single();
      if (error) throw error;
      session = data;
    }

    if (Array.isArray(payload.elements)) {
      const rows = payload.elements.slice(0, 16).map((item, index) => ({
        session_id: session.session_id,
        slot_index: index + 1,
        my_element_name: item?.name || '',
        my_info: item?.info || '',
        my_fall: item?.fall === true,
        my_goe: item?.goe == null ? null : Number(item.goe)
      }));
      const { error } = await supabase.from('session_elements').upsert(rows, { onConflict: 'session_id,slot_index' });
      if (error) throw error;
    }

    if (payload.pcs || payload.pcs_criteria) {
      const rows = CATEGORIES.map(category => ({
        session_id: session.session_id,
        category,
        my_score: Number(payload.pcs?.[category] || 0),
        sub_scores: payload.pcs_criteria?.[category] || []
      }));
      const { error } = await supabase.from('session_pcs').upsert(rows, { onConflict: 'session_id,category' });
      if (error) throw error;
    }
  }
  return { id: String(entry.entry_id) };
}

export const supabaseLegacy = {
  collection(_db, name) {
    if (name !== 'scores') throw new Error(`Unsupported Supabase collection: ${name}`);
    return { name };
  },
  doc(_db, _name, id) {
    return { id: String(id) };
  },
  query(collectionTarget, ...filters) {
    return { collection: collectionTarget, filters };
  },
  where(field, operator, value) {
    if (operator !== '==') throw new Error(`Unsupported where operator: ${operator}`);
    return { field, value };
  },
  async getDocs(target) {
    const filters = Array.isArray(target?.filters) ? target.filters : [];
    const rows = await getLegacyRows(filters);
    return { docs: rows, forEach(callback) { rows.forEach(callback); } };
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
  }
};
