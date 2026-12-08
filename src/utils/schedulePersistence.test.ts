import test from 'node:test';
import assert from 'node:assert/strict';
import type { ScheduleBlock, WeeklyScheduleData } from '../types/schedule';
import {
  createEmptyScheduleMeta,
  hydrateScheduleFromParsed,
  markDayEditedInMeta,
  markScheduleSyncedInMeta,
  mergeCloudScheduleWithLocal,
} from './schedulePersistence';
import { ORDERED_DAY_KEYS } from './scheduleUtils';

function makeBlock(id: string, title: string, start = '08:00', end = '09:00'): ScheduleBlock {
  return {
    id,
    start,
    end,
    title,
    category: 'estudio',
    note: '',
    done: false,
    status: 'pending',
  };
}

function makeWeeklySchedule(lunesBlocks: ScheduleBlock[]): WeeklyScheduleData {
  const days = {} as WeeklyScheduleData['days'];
  for (const dk of ORDERED_DAY_KEYS) {
    days[dk] = dk === 'lunes' ? lunesBlocks : [makeBlock(`${dk}_default`, `Bloque ${dk}`)];
  }
  return {
    days,
    aiSummary: '',
    dailyHistory: {},
  };
}

test('mergeCloudScheduleWithLocal protects newer local edits from stale cloud snapshots on next day', () => {
  const defaultSchedule = makeWeeklySchedule([makeBlock('def_1', 'Bloque por defecto')]);
  const editedSchedule = makeWeeklySchedule([makeBlock('edit_1', 'Mi horario editado ayer')]);
  const staleCloudSchedule = makeWeeklySchedule([makeBlock('old_1', 'Bloque viejo nube')]);

  const localMeta = markDayEditedInMeta(createEmptyScheduleMeta(), 'lunes', 1_700_000_050_000);
  const cloudUpdatedAtMs = 1_700_000_010_000;

  const result = mergeCloudScheduleWithLocal({
    localSchedule: editedSchedule,
    localMeta,
    cloudData: staleCloudSchedule,
    cloudUpdatedAtMs,
    defaultSchedule,
  });

  assert.equal(result.acceptedCloud, false);
  assert.equal(result.shouldPushLocalToCloud, true);
  assert.equal(result.schedule.days.lunes[0].title, 'Mi horario editado ayer');
});

test('mergeCloudScheduleWithLocal accepts strictly newer cloud updates and merges daily history', () => {
  const defaultSchedule = makeWeeklySchedule([makeBlock('def_1', 'Default')]);
  const localSchedule = makeWeeklySchedule([makeBlock('loc_1', 'Local antiguo')]);
  localSchedule.dailyHistory = {
    '2026-12-01': { date: '2026-12-01', total: 5, done: 3, missed: 0, blocks: { b1: 'done' } },
  };

  const newerCloud = makeWeeklySchedule([makeBlock('cld_1', 'Actualizado desde iPad')]);
  newerCloud.dailyHistory = {
    '2026-12-02': { date: '2026-12-02', total: 5, done: 5, missed: 0, blocks: { b1: 'done' } },
  };

  const localMeta = markDayEditedInMeta(createEmptyScheduleMeta(), 'lunes', 1_700_000_010_000);
  const result = mergeCloudScheduleWithLocal({
    localSchedule,
    localMeta,
    cloudData: newerCloud,
    cloudUpdatedAtMs: 1_700_000_090_000,
    defaultSchedule,
  });

  assert.equal(result.acceptedCloud, true);
  assert.equal(result.shouldPushLocalToCloud, false);
  assert.equal(result.schedule.days.lunes[0].title, 'Actualizado desde iPad');
  assert.equal(result.schedule.dailyHistory['2026-12-01']?.done, 3);
  assert.equal(result.schedule.dailyHistory['2026-12-02']?.done, 5);
});

test('mergeCloudScheduleWithLocal always accepts cloud schedule when device has no unsaved local edits (dirtyLocal=false)', () => {
  const defaultSchedule = makeWeeklySchedule([makeBlock('def_1', 'Default')]);
  const tabletStaleCache = makeWeeklySchedule([makeBlock('tab_1', 'Copia antigua tablet')]);
  const iphoneCloud = makeWeeklySchedule([makeBlock('iph_1', 'Editado hoy en iPhone')]);

  // Even if tablet clock was ahead of cloudUpdatedAtMs, dirtyLocal=false means accept remote truth
  const syncedMeta = markScheduleSyncedInMeta(
    markDayEditedInMeta(createEmptyScheduleMeta(), 'lunes', 1_700_000_090_000),
    1_700_000_090_000
  );
  assert.equal(syncedMeta.dirtyLocal, false);

  const result = mergeCloudScheduleWithLocal({
    localSchedule: tabletStaleCache,
    localMeta: syncedMeta,
    cloudData: iphoneCloud,
    cloudUpdatedAtMs: 1_700_000_050_000,
    defaultSchedule,
  });

  assert.equal(result.acceptedCloud, true);
  assert.equal(result.shouldPushLocalToCloud, false);
  assert.equal(result.schedule.days.lunes[0].title, 'Editado hoy en iPhone');
});

test('hydrateScheduleFromParsed preserves intentionally emptied edited day instead of regenerating defaults', () => {
  const fallback = makeWeeklySchedule([makeBlock('def_1', 'Default lunes')]);
  const parsedEmptyLunes = makeWeeklySchedule([]);

  const hydrated = hydrateScheduleFromParsed(parsedEmptyLunes, fallback, ['lunes']);
  assert.equal(hydrated.days.lunes.length, 0);
});
