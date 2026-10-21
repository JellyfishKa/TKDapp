import React, { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { describeProblem } from '../errors';
import { withSession } from '../EventTools';
import { shareXlsx } from '../reports';
import { FEATURE_OFF_TEXT, featureOn } from '../license';
import { useLicense } from '../licenseContext';
import { foregroundOn } from '../theme';
import { Role, asText, entityName, sameId } from '../types';
import { Button, CounterTile, Empty, Notice, ScreenHeader, Section, colors, date, radius, space, touch, type } from '../ui';
import { EntryCollections, isLocalId } from './entryRules';
import { PLACES, PLACE_LABELS, Place, ResultRow, buildResultCommand, clubMedalTable, countMedals, medalLine, resultRows, resultsOpen, resultsPath, totalMedals } from './resultRules';

export type ResultsScreenProps = {
  eventId: string | number; collections: EntryCollections; role: Role; accent: string;
  onBack: () => void;
  /** Queues an outbox command (`event.result.set` / `event.result.clear`). */
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void>;
};

const OFFLINE = 'Нет интернета. Файл с результатами формирует сервер — подключитесь к интернету и нажмите кнопку ещё раз. Места можно отмечать и без интернета.';

/** «Результаты» (0.7.0): places of the tournament's athletes by discipline, medal counters, per-club table (administrator), results.xlsx. */
export function ResultsScreen({ eventId, collections, role, accent, onBack, onCommand }: ResultsScreenProps) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const picking = useRef(new Set<string>());
  // 0.8.0: results.xlsx is a feature of the individual tariff; the results themselves are always shown.
  const excelOn = featureOn(useLicense().license, 'excelReports');
  const event = (collections.events || []).find(row => sameId(row.id, eventId));
  const rows = useMemo(() => resultRows(collections, eventId), [collections, eventId]);
  const medals = totalMedals(rows);
  const clubs = role === 'federation_admin' ? clubMedalTable(collections, rows) : [];
  const open = resultsOpen(event);
  const q = query.trim().toLocaleLowerCase('ru');
  const visible = q ? rows.filter(row => row.name.toLocaleLowerCase('ru').includes(q)) : rows;

  async function pick(row: ResultRow, discipline: string, place: Place) {
    // A fast double tap must not set a place and then clear it: one command per entry+discipline at a time.
    const key = `${asText(row.entry.id)}:${discipline}`;
    if (picking.current.has(key)) return;
    picking.current.add(key);
    try { await pickOnce(row, discipline, place); } finally { setTimeout(() => picking.current.delete(key), 400); }
  }

  async function pickOnce(row: ResultRow, discipline: string, place: Place) {
    setError('');
    const draft = buildResultCommand(collections, row.entry, discipline, place, { role, event });
    if (!draft.ok) { setError(draft.error); return; }
    try { await onCommand?.(draft.type, draft.payload); } catch { /* add() already told the person that saving failed. */ }
  }

  async function download() {
    if (busy) return;
    setBusy(true); setError('');
    try { await withSession((base, token) => shareXlsx(base, token, resultsPath(eventId), `results-${asText(eventId)}`)); }
    catch (e) { setError((e as { status?: unknown } | null)?.status === 404 ? 'Сервер пока не умеет формировать файл результатов. Попробуйте позже.' : describeProblem(e, OFFLINE).message); }
    finally { setBusy(false); }
  }

  if (!event) return <ScrollView style={s.screen} contentContainerStyle={s.content}>
    <ScreenHeader title="Результаты" onBack={onBack} />
    <Empty title="Турнир не найден" detail="Вернитесь назад и обновите данные." />
  </ScrollView>;

  const startsOn = asText(event.startsOn ?? event.starts_on);
  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title="Результаты" purpose={[entityName(event), startsOn ? date(startsOn) : ''].filter(Boolean).join(', ')} onBack={onBack} />
    {!open ? <Notice tone="warning" title="Турнир ещё не начался" detail={`Места можно отмечать с первого дня турнира${startsOn ? ` (${date(startsOn)})` : ''}.`} /> : null}

    <View testID="results-medals" style={s.tiles}>
      <CounterTile testID="results-gold" label="Золото" value={medals.gold} hint="1 место" />
      <CounterTile testID="results-silver" label="Серебро" value={medals.silver} hint="2 место" />
      <CounterTile testID="results-bronze" label="Бронза" value={medals.bronze} hint="3 место" />
      <CounterTile testID="results-participation" label="Участие" value={medals.participation} hint="без медали" />
    </View>

    <Button testID="results-download" title={busy ? 'Готовим файл…' : 'Скачать результаты (Excel)'} icon="report" kind="outline" accent={accent}
      disabled={busy || isLocalId(eventId) || !excelOn} onPress={() => void download()} accessibilityHint={excelOn ? 'Места по дисциплинам и медали по клубам. Нужен интернет.' : FEATURE_OFF_TEXT} />
    {!excelOn ? <Text testID="results-download-license" style={s.help}>{FEATURE_OFF_TEXT}</Text> : null}

    {role === 'federation_admin' ? <Section title="Медали по клубам" count={clubs.length} hint={clubs.length ? 'Золото / Серебро / Бронза / Участие' : undefined}>
      {clubs.length ? clubs.map(club => <View key={club.clubId} testID={`results-club-${club.clubId}`} style={s.row}>
        <Text style={s.name}>{club.name}</Text>
        <Text style={s.help}>{medalLine(club)}</Text>
      </View>) : <Text style={s.help}>Результатов пока нет.</Text>}
    </Section> : null}

    <Section title="Спортсмены" count={rows.length} hint={rows.length ? 'Отметьте место в каждой дисциплине. Повторное нажатие на выбранное место отменяет его.' : undefined}>
      {rows.length > 8 ? <TextInput accessibilityLabel="Поиск спортсмена" placeholder="Начните вводить фамилию" placeholderTextColor={colors.faint} value={query} onChangeText={setQuery} style={s.search} /> : null}
      {!rows.length ? <Empty title="В заявке нет спортсменов" detail="Спортсмены появятся здесь, когда их добавят в заявку на турнир." />
        : visible.map(row => <View key={asText(row.entry.id)} testID={`results-entry-${asText(row.entry.id)}`} style={s.row}>
          <Text style={s.name}>{row.name}</Text>
          {row.results.length ? <Text style={s.help}>{medalLine(countMedals(row.results))}{row.pending ? ' · ждёт отправки' : ''}</Text> : null}
          {!row.lines.length ? <Text style={s.help}>В заявке не выбраны дисциплины. Выберите их в «Заявка и лист жеребьёвки».</Text> : null}
          {isLocalId(row.entry.id) ? <Text style={s.help}>Заявка ещё не отправлена на сервер: места можно будет отметить после отправки.</Text> : null}
          {row.lines.map(line => <View key={line.discipline} style={s.line}>
            <Text style={s.discipline}>{line.label}</Text>
            <View style={s.places} accessibilityRole="radiogroup" accessibilityLabel={`${row.name}, ${line.label}`}>
              {PLACES.map(place => {
                const chosen = line.place === place;
                return <Pressable key={place} testID={`result-place-${asText(row.entry.id)}-${line.discipline}-${place}`} accessibilityRole="radio"
                  accessibilityState={{ checked: chosen, disabled: !open }} accessibilityLabel={`${line.label}: ${PLACE_LABELS[place]}`}
                  disabled={!open} onPress={() => void pick(row, line.discipline, place)}
                  style={({ pressed }) => [s.place, chosen && { backgroundColor: accent, borderColor: accent }, !open && s.placeDisabled, pressed && { opacity: .85 }]}>
                  <Text style={[s.placeText, chosen && { color: foregroundOn(accent) }]}>{place === 0 ? 'Участие' : String(place)}</Text>
                </Pressable>;
              })}
            </View>
          </View>)}
        </View>)}
      {q && !visible.length ? <Text style={s.help}>Никого не нашли. Измените поиск.</Text> : null}
    </Section>
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </ScrollView>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40, gap: space.s },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.s },
  row: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginVertical: 4, backgroundColor: colors.card },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
  line: { marginTop: space.s },
  discipline: { color: colors.ink, fontSize: type.small, fontWeight: '600', marginBottom: 4 },
  places: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  place: { minWidth: touch, minHeight: touch, paddingHorizontal: 12, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  placeDisabled: { opacity: .5 },
  placeText: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  search: { borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, fontSize: type.body, color: colors.ink, backgroundColor: colors.card, marginBottom: space.s },
});
