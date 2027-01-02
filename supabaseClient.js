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

function getOrderedJudgeScores(judges) {
  if (Array.isArray(judges)) return judges.map(Number);
  if (!judges || typeof judges !== 'object') return [];

  const seatNumbers = Object.keys(judges)
    .map(key => /^J(\d+)$/i.exec(key))
    .filter(Boolean)
    .map(match => Number(match[1]));
  if (seatNumbers.length === 0) return Object.values(judges).map(Number);

  const ordered = Array(Math.max(...seatNumbers)).fill(null);
  seatNumbers.forEach(seat => {
    const value = judges[`J${seat}`];
    ordered[seat - 1] = value === undefined || value === null || value === '' ? null : Number(value);
  });
  return ordered;
}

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

async function getEventVideo(eventName) {
  const event = await supabase
    .from('events')
    .select('event_id')
    .eq('event_name', eventName)
    .maybeSingle();
  if (event.error) throw event.error;
  if (!event.data) return '';
  const link = await supabase
    .from('event_video_links')
    .select('video_url')
    .eq('event_id', event.data.event_id)
    .maybeSingle();
  if (link.error) throw link.error;
  return link.data?.video_url || '';
}

async function setEventVideo(eventName, videoUrl) {
  const existingEvent = await supabase
    .from('events')
    .select('event_id')
    .eq('event_name', eventName)
    .maybeSingle();
  if (existingEvent.error) throw existingEvent.error;
  const event = existingEvent.data || await upsertEvent(eventName, 1.33);
  const { error } = await supabase
    .from('event_video_links')
    .upsert({
      event_id: event.event_id,
      video_url: String(videoUrl || '').trim(),
      updated_at: new Date().toISOString()
    }, { onConflict: 'event_id' });
  if (error) throw error;
}

async function getEventPrompt(eventName) {
  const event = await supabase
    .from('events')
    .select('event_id')
    .eq('event_name', eventName)
    .maybeSingle();
  if (event.error) throw event.error;
  if (!event.data) return '';
  const prompt = await supabase
    .from('event_prompts')
    .select('prompt_message')
    .eq('event_id', event.data.event_id)
    .maybeSingle();
  if (prompt.error) throw prompt.error;
  return prompt.data?.prompt_message || '';
}

async function setEventPrompt(eventName, promptMessage) {
  const existingEvent = await supabase
    .from('events')
    .select('event_id')
    .eq('event_name', eventName)
    .maybeSingle();
  if (existingEvent.error) throw existingEvent.error;
  const event = existingEvent.data || await upsertEvent(eventName, 1.33);
  const { error } = await supabase
    .from('event_prompts')
    .upsert({
      event_id: event.event_id,
      prompt_message: String(promptMessage || '').trim(),
      updated_at: new Date().toISOString()
    }, { onConflict: 'event_id' });
  if (error) throw error;
}

async function fetchAllRows(buildQuery) {
  const pageSize = 1000;
  const rows = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) break;
    from += pageSize;
  }

  return rows;
}

async function getLegacyRows(filters = []) {
  const competitionFilter = filters.find(item => item.field === 'competition');
  const stnFilter = filters.find(item => item.field === 'stn');
  const events = await fetchAllRows(() => {
    let query = supabase.from('events').select('*').order('event_id');
    if (competitionFilter) query = query.eq('event_name', String(competitionFilter.value));
    return query;
  });
  if (!events?.length) return [];

  const entries = await fetchAllRows(() => {
    let query = supabase
      .from('skater_entries')
      .select('*')
      .in('event_id', events.map(event => event.event_id))
      .order('entry_id');
    if (stnFilter) query = query.eq('stn', Number(stnFilter.value));
    return query;
  });
  entries.sort((a, b) => (Number(a.stn) || 0) - (Number(b.stn) || 0));
  if (!entries?.length) return [];

  const entryIds = entries.map(entry => entry.entry_id);
  const chunkSize = 100;
  const chunks = [];
  for (let i = 0; i < entryIds.length; i += chunkSize) {
    chunks.push(entryIds.slice(i, i + chunkSize));
  }

  const fetchEntryChunks = async (table, configureQuery) => {
    const rows = [];
    for (const chunk of chunks) {
      rows.push(...await fetchAllRows(() => configureQuery(
        supabase.from(table).select('*').in('entry_id', chunk)
      )));
    }
    return rows;
  };

  const [elements, pcs, sessions] = await Promise.all([
    fetchEntryChunks('official_elements', query => query.order('entry_id').order('slot_index')),
    fetchEntryChunks('official_pcs', query => query.order('entry_id').order('category')),
    fetchEntryChunks('judging_sessions', query => query.order('entry_id').order('created_at', { ascending: false }))
  ]);

  const sessionIds = sessions.map(session => session.session_id);
  const sessionChunks = [];
  for (let i = 0; i < sessionIds.length; i += chunkSize) {
    sessionChunks.push(sessionIds.slice(i, i + chunkSize));
  }

  const fetchSessionChunks = async (table, configureQuery) => {
    const rows = [];
    for (const chunk of sessionChunks) {
      rows.push(...await fetchAllRows(() => configureQuery(
        supabase.from(table).select('*').in('session_id', chunk)
      )));
    }
    return rows;
  };

  const [sessionElementRows, sessionPcsRows] = sessionIds.length
    ? await Promise.all([
        fetchSessionChunks('session_elements', query => query.order('session_id').order('slot_index')),
        fetchSessionChunks('session_pcs', query => query.order('session_id').order('category'))
      ])
    : [[], []];

  return entries.map(entry => {
    const event = events.find(item => item.event_id === entry.event_id);
    const entryElements = elements.filter(item => item.entry_id === entry.entry_id);
    const entryPcs = pcs.filter(item => item.entry_id === entry.entry_id);
    const session = sessions.find(item => item.entry_id === entry.entry_id) || null;
    const entrySessionElements = session
      ? sessionElementRows.filter(item => item.session_id === session.session_id)
      : [];
    const entrySessionPcs = session
      ? sessionPcsRows.filter(item => item.session_id === session.session_id)
      : [];
    const notes = session?.pcs_notes && typeof session.pcs_notes === 'object' ? session.pcs_notes : {};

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
        planned_elements: entryElements.map(item =>
          item.planned_element_name || item.element_name
        ),
        planned_info: entryElements.map(item => item.info),
        planned_falls: entryElements.map(item => item.fall),
        original_elements: entryElements.map(item => ({
          id: item.slot_index,
          name: item.planned_element_name || item.element_name,
          info: item.info,
          fall: item.fall
        })),
        official_elements: entryElements.map(item => ({
          num: item.slot_index,
          name: item.element_name,
          bv: item.base_value,
          goe: item.panel_goe,
          judges: getOrderedJudgeScores(item.judges_goe)
        })),
        official_pcs: Object.fromEntries(CATEGORIES.map(category => {
          const item = entryPcs.find(value => value.category === category);
          return [category, getOrderedJudgeScores(item?.judges_scores)];
        })),
        elements: entrySessionElements.map(item => ({
          id: item.slot_index,
          name: item.my_element_name,
          info: item.my_info,
          fall: item.my_fall,
          goe: item.my_goe
        })),
        pcs: Object.fromEntries(CATEGORIES.map(category => {
          const item = entrySessionPcs.find(value => value.category === category);
          return [category, item ? Number(item.my_score) : 0];
        })),
        pcs_criteria: Object.fromEntries(CATEGORIES.map(category => {
          const item = entrySessionPcs.find(value => value.category === category);
          return [category, Array.isArray(item?.sub_scores) ? item.sub_scores : []];
        })),
        official_stats: notes.official_stats || {},
        pcs_criteria_notes: notes.pcs_criteria_notes || {},
        manual_flags: notes.manual_flags || [],
        manual_notes: notes.manual_notes || [],
        lack_info_flags: notes.lack_info_flags || [],
        flag_notes: notes.flag_notes || {},
        judge_comparison: notes.judge_comparison || null,
        timestamp: session?.created_at || null
      })
    };
  });
}

async function setDoc(target, payload) {
  const entryId = Number(target?.id);
  if (!Number.isInteger(entryId) || entryId <= 0) {
    throw new Error('Invalid skater entry id. Use addDoc for a new skater.');
  }

  const { data: entry, error: entryError } = await supabase
    .from('skater_entries')
    .select('*')
    .eq('entry_id', entryId)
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
  const updates = { event_id: event.event_id };
  if (payload.stn !== undefined) {
    updates.stn = payload.stn === '' || payload.stn == null ? null : parseInt(payload.stn, 10);
  }
  if (payload.skater !== undefined || payload.name !== undefined) {
    updates.skater_name = payload.skater || payload.name || entry?.skater_name;
  }
  if (payload.noc !== undefined) updates.noc = payload.noc || null;
  if (payload.official_tss != null) updates.official_tss = payload.official_tss;
  if (payload.official_tes != null) updates.official_tes = payload.official_tes;
  if (Number.isFinite(Number(officialPcs))) updates.official_pcs = Number(officialPcs);
  if (payload.deductions != null) updates.deductions = payload.deductions;

  const { data: savedEntry, error } = await supabase
    .from('skater_entries')
    .update(updates)
    .eq('entry_id', entryId)
    .select('*')
    .single();
  if (error) throw error;

  if (Array.isArray(payload.planned_elements) || Array.isArray(payload.official_elements)) {
    const rows = Array.from({ length: 16 }, (_, index) => {
      const parsed = payload.official_elements?.[index];
      return {
        entry_id: savedEntry.entry_id,
        slot_index: index + 1,
        planned_element_name: payload.planned_elements?.[index] || '',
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

  if (
    payload.elements
    || payload.pcs
    || payload.pcs_criteria
    || payload.official_stats
    || payload.pcs_criteria_notes
    || payload.manual_flags
    || payload.manual_notes
    || payload.lack_info_flags
    || payload.flag_notes
    || payload.judge_comparison
  ) {
    const { data: existingSession } = await supabase
      .from('judging_sessions')
      .select('*')
      .eq('entry_id', savedEntry.entry_id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    let session = payload._newSession ? null : existingSession;
    const existingNotes = session?.pcs_notes && typeof session.pcs_notes === 'object'
      ? session.pcs_notes
      : {};
    const notes = {
      ...existingNotes,
      ...(payload.official_stats !== undefined ? { official_stats: payload.official_stats } : {}),
      ...(payload.pcs_criteria_notes !== undefined ? { pcs_criteria_notes: payload.pcs_criteria_notes } : {}),
      ...(payload.manual_flags !== undefined ? { manual_flags: payload.manual_flags } : {}),
      ...(payload.manual_notes !== undefined ? { manual_notes: payload.manual_notes } : {}),
      ...(payload.lack_info_flags !== undefined ? { lack_info_flags: payload.lack_info_flags } : {}),
      ...(payload.flag_notes !== undefined ? { flag_notes: payload.flag_notes } : {}),
      ...(payload.judge_comparison !== undefined ? { judge_comparison: payload.judge_comparison } : {})
    };

    if (session) {
      const { error: sessionError } = await supabase
        .from('judging_sessions')
        .update({ pcs_notes: notes, general_note: payload.general_note ?? session.general_note })
        .eq('session_id', session.session_id);
      if (sessionError) throw sessionError;
    } else {
      const { data, error: sessionError } = await supabase
        .from('judging_sessions')
        .insert({ entry_id: savedEntry.entry_id, session_type: 'PRACTICE', pcs_notes: notes })
        .select('*')
        .single();
      if (sessionError) throw sessionError;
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
      const { error: sessionElementsError } = await supabase
        .from('session_elements')
        .upsert(rows, { onConflict: 'session_id,slot_index' });
      if (sessionElementsError) throw sessionElementsError;
    }

    if (payload.pcs || payload.pcs_criteria) {
      const rows = CATEGORIES.map(category => ({
        session_id: session.session_id,
        category,
        my_score: Number(payload.pcs?.[category] || 0),
        sub_scores: payload.pcs_criteria?.[category] || []
      }));
      const { error: sessionPcsError } = await supabase
        .from('session_pcs')
        .upsert(rows, { onConflict: 'session_id,category' });
      if (sessionPcsError) throw sessionPcsError;
    }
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
  async getEventVideo(eventName) {
    return getEventVideo(eventName);
  },
  async setEventVideo(eventName, videoUrl) {
    return setEventVideo(eventName, videoUrl);
  },
  async getEventPrompt(eventName) {
    return getEventPrompt(eventName);
  },
  async setEventPrompt(eventName, promptMessage) {
    return setEventPrompt(eventName, promptMessage);
  },
  async setDoc(target, payload) {
    return setDoc(target, payload);
  },
  async addDoc(_target, payload) {
    const event = await upsertEvent(payload.competition, Number(payload.factor) || 1.33);
    const stn = payload.stn === '' || payload.stn == null ? null : parseInt(payload.stn, 10);
    const { data, error } = await supabase.from('skater_entries').insert({
      event_id: event.event_id,
      stn,
      skater_name: payload.skater || `TBD_STN${stn ?? 'UNKNOWN'}`,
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
  },
  async renameEvent(oldName, newName, factor) {
    const oldNameTrimmed = String(oldName || '').trim();
    const newNameTrimmed = String(newName || '').trim();
    if (!oldNameTrimmed || !newNameTrimmed) throw new Error('Old and new event names are required.');
    if (oldNameTrimmed === newNameTrimmed) {
      await upsertEvent(newNameTrimmed, Number(factor) || 1.33);
      return { oldName: oldNameTrimmed, newName: newNameTrimmed, entryIdMap: {} };
    }

    const { data: oldEvent, error: oldError } = await supabase
      .from('events')
      .select('event_id')
      .eq('event_name', oldNameTrimmed)
      .maybeSingle();
    if (oldError) throw oldError;
    if (!oldEvent) throw new Error(`Event not found: ${oldNameTrimmed}`);

    const newEvent = await upsertEvent(newNameTrimmed, Number(factor) || 1.33);

    const { data: oldVideoLink, error: oldVideoError } = await supabase
      .from('event_video_links')
      .select('video_url')
      .eq('event_id', oldEvent.event_id)
      .maybeSingle();
    if (oldVideoError) throw oldVideoError;
    if (oldVideoLink) {
      const { error: videoMoveError } = await supabase
        .from('event_video_links')
        .upsert({
          event_id: newEvent.event_id,
          video_url: oldVideoLink.video_url,
          updated_at: new Date().toISOString()
        }, { onConflict: 'event_id' });
      if (videoMoveError) throw videoMoveError;
    }

    const { data: sourceEntries, error: sourceEntriesError } = await supabase
      .from('skater_entries')
      .select('*')
      .eq('event_id', oldEvent.event_id);
    if (sourceEntriesError) throw sourceEntriesError;

    const { data: targetEntries, error: targetEntriesError } = await supabase
      .from('skater_entries')
      .select('*')
      .eq('event_id', newEvent.event_id);
    if (targetEntriesError) throw targetEntriesError;

    const entryIdMap = {};
    for (const source of sourceEntries || []) {
      const target = source.stn == null
        ? null
        : (targetEntries || []).find(entry =>
          entry.stn === source.stn && entry.skater_name === source.skater_name
        );

      if (!target) {
        const { error: moveError } = await supabase
          .from('skater_entries')
          .update({ event_id: newEvent.event_id })
          .eq('entry_id', source.entry_id);
        if (moveError) throw moveError;
        entryIdMap[String(source.entry_id)] = String(source.entry_id);
        continue;
      }

      const { data: sourceElements, error: sourceElementsError } = await supabase
        .from('official_elements')
        .select('*')
        .eq('entry_id', source.entry_id);
      if (sourceElementsError) throw sourceElementsError;
      if (sourceElements?.length) {
        const rows = sourceElements.map(row => ({
          entry_id: target.entry_id,
          slot_index: row.slot_index,
          planned_element_name: row.planned_element_name || row.element_name,
          element_name: row.element_name,
          info: row.info,
          fall: row.fall,
          base_value: row.base_value,
          panel_goe: row.panel_goe,
          judges_goe: row.judges_goe
        }));
        const { error } = await supabase
          .from('official_elements')
          .upsert(rows, { onConflict: 'entry_id,slot_index' });
        if (error) throw error;
      }

      const { data: sourcePcs, error: sourcePcsError } = await supabase
        .from('official_pcs')
        .select('*')
        .eq('entry_id', source.entry_id);
      if (sourcePcsError) throw sourcePcsError;
      if (sourcePcs?.length) {
        const rows = sourcePcs.map(row => ({
          entry_id: target.entry_id,
          category: row.category,
          panel_score: row.panel_score,
          judges_scores: row.judges_scores
        }));
        const { error } = await supabase
          .from('official_pcs')
          .upsert(rows, { onConflict: 'entry_id,category' });
        if (error) throw error;
      }

      const { error: sessionsError } = await supabase
        .from('judging_sessions')
        .update({ entry_id: target.entry_id })
        .eq('entry_id', source.entry_id);
      if (sessionsError) throw sessionsError;

      const { error: targetUpdateError } = await supabase
        .from('skater_entries')
        .update({
          noc: source.noc || target.noc,
          official_tss: target.official_tss ?? source.official_tss,
          official_tes: target.official_tes ?? source.official_tes,
          official_pcs: target.official_pcs ?? source.official_pcs,
          deductions: target.deductions ?? source.deductions
        })
        .eq('entry_id', target.entry_id);
      if (targetUpdateError) throw targetUpdateError;

      const { error: deleteEntryError } = await supabase
        .from('skater_entries')
        .delete()
        .eq('entry_id', source.entry_id);
      if (deleteEntryError) throw deleteEntryError;
      entryIdMap[String(source.entry_id)] = String(target.entry_id);
    }

    const { error: deleteError } = await supabase
      .from('events')
      .delete()
      .eq('event_id', oldEvent.event_id);
    if (deleteError) throw deleteError;

    return { oldName: oldNameTrimmed, newName: newNameTrimmed, entryIdMap };
  }
};
