import React, { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { EVENT_ARCHIVED_TEXT, isEventArchived } from '../archive';
import { describeProblem } from '../errors';
import { withSession } from '../EventTools';
import { shareXlsx } from '../reports';
import { FEATURE_OFF_TEXT, featureOn } from '../license';
import { useLicense } from '../licenseContext';
import { foregroundOn } from '../theme';
import { Role, Staff, asText, entityName, sameId } from '../types';
import { Button, Chips, CounterTile, Empty, makeStyles, Notice, ScreenHeader, Section, confirmAction, date, radius, space, touch, type, useUiTheme } from '../ui';
import { asCorrection, canStartCorrection, participantsCount, resultsMode, summaryLines } from './resultsSummary';
import { EntryCollections, isLocalId } from './entryRules';
import { categoryLine, venueLine } from './protocolRules';
import {
  FESTIVAL_PLACES, FestivalPlace, MAIN_STAGES, MEDAL_ICONS, MEDAL_OUTCOMES, Outcome, offersStages, ResultLine, ResultRow, ResultsScope, buildFestivalCommand, buildResultCommand,
  clubMedalTable, countFestivalMedals, festivalMedalLine, festivalTotal, markingProgress, medalLine, myAthleteIds, outcomeLabel, resultRows, resultsOpen, resultsPath,
  scopeRows, sortForMarking, totalMedals,
} from './resultRules';
import { eventLevelLabel, festivalDisciplinesOf } from './eventLevel';

export type ResultsScreenProps = {
  eventId: string | number; collections: EntryCollections; role: Role; accent: string;
  /** Signed-in staff member: a coach's groups decide «Мои спортсмены». */
  staff?: Staff;
  onBack: () => void;
  /** Queues an outbox command (`event.result.set` / `event.result.clear`). */
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void>;
};

const OFFLINE = 'Нет интернета. Файл с результатами формирует сервер — подключитесь к интернету и нажмите кнопку ещё раз. Места можно отмечать и без интернета.';
/** Cards rendered at once; a federation-wide list grows by this much on «Показать ещё». */
const PAGE = 25;

/**
 * «Результаты» (0.7.0, redesigned in 0.8.4 for a coach in the hall with one hand): per athlete and discipline the
 * category from the organizer's protocol and one outcome picker (place, round of elimination, «Участие», «Не выступал»);
 * medal counters, per-club table (administrator), results.xlsx.
 */
export function ResultsScreen({ eventId, collections, role, accent, staff, onBack, onCommand }: ResultsScreenProps) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [lineError, setLineError] = useState<{ key: string; text: string } | null>(null);
  const [scopeChoice, setScopeChoice] = useState<ResultsScope | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [moreStages, setMoreStages] = useState<ReadonlySet<string>>(new Set());
  const picking = useRef(new Set<string>());
  // The order is decided by what was marked when an athlete was first shown: a card does not jump away from under the finger after a tap.
  const firstSeenDone = useRef(new Map<string, boolean>());
  // 0.8.0: results.xlsx is a feature of the individual tariff; the results themselves are always shown.
  const excelOn = featureOn(useLicense().license, 'excelReports');
  const event = (collections.events || []).find(row => sameId(row.id, eventId));
  const rows = useMemo(() => resultRows(collections, eventId), [collections, eventId]);
  const mine = useMemo(() => role === 'coach' && staff ? myAthleteIds(collections, staff) : new Set<string>(), [collections, role, staff]);
  const mineCount = rows.filter(row => mine.has(row.athleteId)).length;
  // Coaches start with their own athletes; with none of them in the application, with everyone.
  const scope: ResultsScope = role !== 'coach' ? 'all' : scopeChoice ?? (mineCount ? 'mine' : 'all');
  const scoped = scopeRows(rows, scope, mine);
  for (const row of scoped) { const key = asText(row.entry.id); if (!firstSeenDone.current.has(key)) firstSeenDone.current.set(key, row.done); }
  const ordered = sortForMarking(scoped, row => firstSeenDone.current.get(asText(row.entry.id)) ?? row.done);
  const medals = totalMedals(scoped);
  // Migration 040: festival medals are counted apart from the championship ones.
  const festivalMedals = countFestivalMedals(scoped.flatMap(row => row.results));
  const showFestival = festivalDisciplinesOf(event).length > 0 || festivalTotal(festivalMedals) > 0;
  const [straight, setStraight] = useState<ReadonlySet<string>>(new Set());
  const progress = markingProgress(scoped);
  const clubs = role === 'federation_admin' ? clubMedalTable(collections, rows) : [];
  // 0.8.5: an archived tournament opens read-only.
  const archived = isEventArchived(event);
  // 0.8.x: after the tournament the screen is a read-only summary; «Режим исправления» brings the picker back.
  const [correcting, setCorrecting] = useState(false);
  const mode = resultsMode(event, correcting);
  const open = resultsOpen(event) && !archived && mode !== 'summary';
  const q = query.trim().toLocaleLowerCase('ru');
  const visible = q ? ordered.filter(row => row.name.toLocaleLowerCase('ru').includes(q)) : ordered;
  const shown = visible.slice(0, limit);
  // 0.8.x summary after the tournament: one line per athlete and discipline, best result first.
  const summary = summaryLines(scoped);
  const summaryVisible = q ? summary.filter(line => line.name.toLocaleLowerCase('ru').includes(q)) : summary;
  const summaryShown = summaryVisible.slice(0, limit * 2);

  async function pick(row: ResultRow, discipline: string, outcome: Outcome | { festival: FestivalPlace }) {
    // A fast double tap must not set a result and then clear it: one command per entry+discipline at a time.
    const key = `${asText(row.entry.id)}:${discipline}`;
    if (picking.current.has(key)) return;
    picking.current.add(key);
    try { await pickOnce(row, key, discipline, outcome); } finally { setTimeout(() => picking.current.delete(key), 400); }
  }

  async function pickOnce(row: ResultRow, key: string, discipline: string, outcome: Outcome | { festival: FestivalPlace }) {
    setLineError(null);
    const draft = typeof outcome === 'object' ? buildFestivalCommand(collections, row.entry, discipline, outcome.festival, { role, event })
      : buildResultCommand(collections, row.entry, discipline, outcome, { role, event });
    if (!draft.ok) { setLineError({ key, text: draft.error }); return; }
    const sent = mode === 'correcting' ? asCorrection(draft) : draft;
    if (!sent.ok) return;
    try { await onCommand?.(sent.type, sent.payload); } catch { /* add() already told the person that saving failed. */ }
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
  const endsOn = asText(event.endsOn ?? event.ends_on);
  const dates = startsOn ? endsOn && date(endsOn) !== date(startsOn) ? `${date(startsOn)} – ${date(endsOn)}` : date(startsOn) : '';

  function renderLine(row: ResultRow, line: ResultLine) {
    const entryId = asText(row.entry.id);
    const key = `${entryId}:${line.discipline}`;
    const placements = line.placements?.length ? line.placements : line.placement ? [line.placement] : [];
    const category = placements.map(categoryLine).filter(Boolean).join('\n');
    const venue = [...new Set(placements.map(venueLine).filter(Boolean))].join('\n');
    const canPick = open && !isLocalId(row.entry.id);
    const showMore = moreStages.has(key) || line.outcome === '1/64';
    const option = (outcome: Outcome, label: string, style?: object) => {
      const chosen = line.outcome === outcome;
      return <Pressable key={outcome} testID={`result-${entryId}-${line.discipline}-${outcome}`} accessibilityRole="radio"
        accessibilityState={{ checked: chosen, disabled: !canPick }} accessibilityLabel={`${line.label}: ${outcomeLabel(outcome, row.sex)}`}
        accessibilityHint={chosen ? 'Нажмите ещё раз, чтобы отменить' : undefined}
        disabled={!canPick} onPress={() => void pick(row, line.discipline, outcome)}
        style={({ pressed }) => [s.option, style, chosen && { backgroundColor: accent, borderColor: accent }, pressed && { opacity: .8 }]}>
        <Text maxFontSizeMultiplier={1.3} style={[s.optionText, chosen && { color: foregroundOn(accent) }]}>{label}</Text>
      </Pressable>;
    };
    // Migration 040: «Фестиваль (четвёрка)» first; the main part only for the festival winner (or straight to it, without a festival).
    const festivalPlace = line.festivalPlace ?? null;
    const showMain = !line.festival || festivalPlace === 1 || (festivalPlace === null && (line.outcome !== null || straight.has(key)));
    const mainText = line.outcome ? `${line.outcome in MEDAL_ICONS ? `${MEDAL_ICONS[line.outcome as '1' | '2' | '3']} ` : ''}${outcomeLabel(line.outcome, row.sex)}` : '';
    const outcomeText = festivalPlace !== null
      ? `Фестиваль: ${festivalPlace} место${festivalPlace === 1 ? ` · ${mainText ? `основная часть: ${mainText}` : 'основная часть не отмечена'}` : ''}`
      : mainText || 'Итог не отмечен';
    const festivalOption = (place: FestivalPlace) => {
      const chosen = festivalPlace === place;
      return <Pressable key={place} testID={`result-festival-${entryId}-${line.discipline}-${place}`} accessibilityRole="radio"
        accessibilityState={{ checked: chosen, disabled: !canPick }} accessibilityLabel={`${line.label}: фестиваль, ${place} место`}
        accessibilityHint={chosen ? 'Нажмите ещё раз, чтобы отменить' : undefined}
        disabled={!canPick} onPress={() => void pick(row, line.discipline, { festival: place })}
        style={({ pressed }) => [s.option, s.medal, chosen && { backgroundColor: accent, borderColor: accent }, pressed && { opacity: .8 }]}>
        <Text maxFontSizeMultiplier={1.3} style={[s.optionText, chosen && { color: foregroundOn(accent) }]}>{`${MEDAL_ICONS[String(place) as '1' | '2' | '3']} ${place}`}</Text>
      </Pressable>;
    };
    return <View key={line.discipline} style={s.line} testID={`results-line-${key}`}>
      <View style={s.lineHead}>
        <Text style={s.discipline}>{line.label}</Text>
        <Text testID={`result-outcome-${key}`} style={[s.outcome, line.done || festivalPlace !== null ? s.outcomeSet : s.outcomeEmpty]}>
          {outcomeText}
          {line.result?.pendingSync === true ? ' · ждёт отправки' : ''}
        </Text>
      </View>
      {category ? <Text testID={`result-category-${key}`} style={s.category}>{category}</Text> : null}
      {venue ? <Text style={s.venue}>{venue}</Text> : null}
      {canPick && line.festival ? <View accessibilityRole="radiogroup" accessibilityLabel={`${row.name}, ${line.label}, фестиваль`} style={s.picker}>
        <Text style={s.stageLabel}>Фестиваль (четвёрка)</Text>
        <View style={s.optionRow}>{FESTIVAL_PLACES.map(festivalOption)}</View>
        <Text style={s.help}>{festivalPlace === null ? 'Медаль фестиваля получает каждый. В основную часть выходит только 1 место.'
          : festivalPlace === 1 ? 'Отметьте итог основной части ниже.' : 'В основную часть выходит только 1 место. Нажмите выбранное место ещё раз, чтобы отменить.'}</Text>
        {festivalPlace === null && !showMain ? <Pressable testID={`result-straight-${key}`} accessibilityRole="button" onPress={() => setStraight(current => new Set(current).add(key))}
          style={({ pressed }) => [s.option, s.moreOption, pressed && { opacity: .8 }]}><Text style={s.moreText}>Без фестиваля — сразу основная часть</Text></Pressable> : null}
        {showMain ? <Text style={[s.stageLabel, { marginTop: space.s }]}>Основная часть</Text> : null}
      </View> : null}
      {canPick && showMain ? <View accessibilityRole="radiogroup" accessibilityLabel={`${row.name}, ${line.label}`} style={s.picker}>
        <View style={s.optionRow}>{MEDAL_OUTCOMES.map(outcome => option(outcome, `${MEDAL_ICONS[outcome]} ${outcome}`, s.medal))}</View>
        {offersStages(line.discipline) ? <>
          <Text style={s.stageLabel}>{row.sex === 'f' ? 'Выбыла в:' : 'Выбыл в:'}</Text>
          <View style={s.optionRow}>
            {MAIN_STAGES.map(stage => option(stage, stage))}
            {showMore ? option('1/64', '1/64') : <Pressable testID={`result-more-${key}`} accessibilityRole="button" accessibilityLabel="Показать 1/64"
              onPress={() => setMoreStages(current => new Set(current).add(key))} style={({ pressed }) => [s.option, s.moreOption, pressed && { opacity: .8 }]}>
              <Text style={s.moreText}>ещё</Text>
            </Pressable>}
          </View>
        </> : null}
        <View style={s.optionRow}>
          {option('participation', 'Участие')}
          {option('dns', row.sex === 'f' ? 'Не выступала' : 'Не выступал')}
        </View>
        {line.outcome ? <Text style={s.help}>Ошиблись? Нажмите выбранный итог ещё раз — он отменится.</Text> : null}
      </View> : null}
      {lineError?.key === key ? <Text style={s.lineError}>{lineError.text}</Text> : null}
    </View>;
  }

  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <ScreenHeader title="Результаты" purpose={[entityName(event), eventLevelLabel(event), dates].filter(Boolean).join(', ')} onBack={onBack} />
    {archived ? <Notice tone="info" title="Турнир в архиве" detail={EVENT_ARCHIVED_TEXT} />
      : mode === 'waiting' ? <Notice tone="warning" title={startsOn ? `Отмечать можно с ${date(startsOn)}` : 'Турнир ещё не начался'}
      detail="До начала турнира здесь только список спортсменов и их категории. Кнопки с местами появятся в первый день турнира." />
      : mode === 'summary' ? <Notice tone="info" title="Турнир завершён" detail="Итоги ниже. Исправить результат можно кнопкой «Изменить результаты» внизу." />
      : mode === 'correcting' ? <View testID="results-correcting" style={s.correcting}>
        <Text style={s.correctingTitle}>Режим исправления</Text>
        <Text style={s.help}>Турнир завершён. Каждое изменение сохранится как исправление: кто и когда его сделал.</Text>
        <Button testID="results-correcting-done" title="Готово" accent={accent} onPress={() => setCorrecting(false)} />
      </View> : null}

    {role === 'coach' ? <Chips<ResultsScope> value={scope} onChange={value => { setScopeChoice(value); setLimit(PAGE); }}
      items={[{ value: 'mine', label: `Мои спортсмены (${mineCount})`, testID: 'results-scope-mine' }, { value: 'all', label: `Все (${rows.length})`, testID: 'results-scope-all' }]} /> : null}

    {progress.total && mode !== 'summary' ? <View testID="results-progress" style={s.progress} accessibilityLabel={progress.text}>
      <Text style={s.progressText}>{progress.text}</Text>
      <View style={s.bar}><View style={[s.barFill, { backgroundColor: accent, width: `${Math.round(progress.marked / progress.total * 100)}%` }]} /></View>
    </View> : null}

    <View testID="results-medals" style={s.tiles}>
      <CounterTile testID="results-gold" label="Золото" value={medals.gold} hint="1 место" />
      <CounterTile testID="results-silver" label="Серебро" value={medals.silver} hint="2 место" />
      <CounterTile testID="results-bronze" label="Бронза" value={medals.bronze} hint="3 место" />
      <CounterTile testID="results-participation" label="Участие" value={medals.participation} hint="без медали" />
    </View>
    {showFestival ? <View testID="results-festival-medals" style={s.tiles}>
      <CounterTile testID="results-festival-gold" label="Фестиваль: золото" value={festivalMedals.gold} hint="1 место в четвёрке" />
      <CounterTile testID="results-festival-silver" label="Фестиваль: серебро" value={festivalMedals.silver} hint="2 место" />
      <CounterTile testID="results-festival-bronze" label="Фестиваль: бронза" value={festivalMedals.bronze} hint="3 место" />
    </View> : null}

    {mode === 'summary' ? <Section title="Итоги" count={summary.length} hint={`Участников: ${participantsCount(scoped)}. Сначала лучшие результаты.`}>
      {scoped.length > 8 ? <TextInput accessibilityLabel="Поиск спортсмена" placeholder="Начните вводить фамилию" placeholderTextColor={colors.faint} value={query} onChangeText={text => { setQuery(text); setLimit(PAGE * 2); }} style={s.search} /> : null}
      {!summary.length ? <Empty title="Результатов нет" detail="В заявке нет спортсменов с дисциплинами." /> : <View testID="results-summary" style={s.table}>
        {summaryShown.map(line => <View key={line.key} testID={`results-summary-${line.key}`} style={s.tableRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.tableName}>{line.name}</Text>
            <Text style={s.help}>{[line.label, line.category, line.venue].filter(Boolean).join(' · ')}</Text>
          </View>
          <Text style={[s.tableResult, line.rank < 400 && s.tableMedal]}>{line.outcome && line.outcome in MEDAL_ICONS ? `${MEDAL_ICONS[line.outcome as '1' | '2' | '3']} ` : ''}{line.text}{line.pending ? ' · ждёт отправки' : ''}</Text>
        </View>)}
      </View>}
      {summaryVisible.length > summaryShown.length ? <Button testID="results-more" title={`Показать ещё (${summaryVisible.length - summaryShown.length})`} kind="outline" accent={accent} onPress={() => setLimit(value => value + PAGE * 2)} /> : null}
      {canStartCorrection(event) ? <Button testID="results-correct" title="Изменить результаты" kind="outline" accent={accent}
        onPress={() => confirmAction('Турнир завершён', 'Включить режим исправления? Изменения сохранятся как исправления: кто и когда их сделал.', 'Включить', () => setCorrecting(true), false)} /> : null}
    </Section> : <Section title={scope === 'mine' ? 'Мои спортсмены' : 'Спортсмены'} count={scoped.length}
      hint={scoped.length && open ?'Сначала те, у кого итог ещё не отмечен. Отметьте итог в каждой дисциплине — можно без интернета.' : undefined}>
      {scoped.length > 8 ? <TextInput accessibilityLabel="Поиск спортсмена" placeholder="Начните вводить фамилию" placeholderTextColor={colors.faint} value={query} onChangeText={text => { setQuery(text); setLimit(PAGE); }} style={s.search} /> : null}
      {!scoped.length ? <Empty title="В заявке нет спортсменов" detail="Спортсмены появятся здесь, когда их добавят в заявку на турнир." />
        : shown.map(row => <View key={asText(row.entry.id)} testID={`results-entry-${asText(row.entry.id)}`} style={[s.card, row.done && s.cardDone]}>
          <View style={s.cardHead}>
            <Text style={s.name}>{row.name}</Text>
            {row.lines.length ? <Text style={[s.badge, row.done ? s.badgeDone : s.badgeTodo]}>{row.done ? '✓ Готово' : `${row.marked} из ${row.lines.length}`}</Text> : null}
          </View>
          {!row.lines.length ? <Text style={s.help}>В заявке не выбраны дисциплины. Выберите их в разделе «Заявка» на экране турнира.</Text> : null}
          {isLocalId(row.entry.id) ? <Text style={s.help}>Заявка ещё не отправлена на сервер: итог можно будет отметить после отправки.</Text> : null}
          {row.lines.map(line => renderLine(row, line))}
        </View>)}
      {visible.length > shown.length ? <Button testID="results-more" title={`Показать ещё (${visible.length - shown.length})`} kind="outline" accent={accent} onPress={() => setLimit(value => value + PAGE)} /> : null}
      {q && !visible.length ? <Text style={s.help}>Никого не нашли. Измените поиск.</Text> : null}
    </Section>}

    {role === 'federation_admin' ? <Section title="Медали по клубам" count={clubs.length} hint={clubs.length ? 'Золото / Серебро / Бронза / Участие' : undefined}>
      {clubs.length ? clubs.map(club => <View key={club.clubId} testID={`results-club-${club.clubId}`} style={s.clubRow}>
        <Text style={s.name}>{club.name}</Text>
        <Text style={s.help}>{medalLine(club)}</Text>
        {showFestival ? <Text testID={`results-club-festival-${club.clubId}`} style={s.help}>{festivalMedalLine(club.festival)}</Text> : null}
      </View>) : <Text style={s.help}>Результатов пока нет.</Text>}
    </Section> : null}

    <Button testID="results-download" title={busy ? 'Готовим файл…' : 'Скачать результаты (Excel)'} icon="report" kind="outline" accent={accent}
      disabled={busy || isLocalId(eventId) || !excelOn} onPress={() => void download()} accessibilityHint={excelOn ? 'Места по дисциплинам и медали по клубам. Нужен интернет.' : FEATURE_OFF_TEXT} />
    {!excelOn ? <Text testID="results-download-license" style={s.help}>{FEATURE_OFF_TEXT}</Text> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </ScrollView>;
}

const useStyles = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  content: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 40, gap: space.s },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  progress: { gap: 6, marginTop: space.s },
  progressText: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  bar: { height: 8, borderRadius: radius.pill, backgroundColor: colors.line, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: radius.pill },
  card: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginVertical: 6, backgroundColor: colors.card },
  cardDone: { borderColor: colors.success },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.s },
  name: { flex: 1, color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  badge: { fontSize: type.small, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, overflow: 'hidden' },
  badgeDone: { color: colors.success, backgroundColor: colors.successBg },
  badgeTodo: { color: colors.warning, backgroundColor: colors.warningBg },
  help: { fontSize: type.small, color: colors.muted, lineHeight: 20 },
  line: { marginTop: space.m, paddingTop: space.s, borderTopWidth: 1, borderTopColor: colors.line },
  lineHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: space.s },
  discipline: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  outcome: { fontSize: type.body, fontWeight: '800' },
  outcomeSet: { color: colors.success },
  outcomeEmpty: { color: colors.muted, fontWeight: '600' },
  category: { color: colors.ink, fontSize: type.small, lineHeight: 20, marginTop: 2 },
  venue: { color: colors.info, fontSize: type.small, fontWeight: '700', marginTop: 2 },
  picker: { marginTop: space.s, gap: 6 },
  optionRow: { flexDirection: 'row', gap: 8 },
  option: { flex: 1, minHeight: touch + 4, paddingHorizontal: 4, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card },
  medal: { minHeight: 56 },
  optionText: { color: colors.ink, fontSize: type.lead, fontWeight: '800', textAlign: 'center' },
  moreOption: { borderStyle: 'dashed' },
  moreText: { color: colors.muted, fontSize: type.body, fontWeight: '700' },
  stageLabel: { color: colors.muted, fontSize: type.small, fontWeight: '700', marginTop: 2 },
  lineError: { color: colors.danger, backgroundColor: colors.dangerBg, fontSize: type.small, lineHeight: 20, padding: space.s, borderRadius: radius.s, marginTop: 6 },
  correcting: { borderWidth: 2, borderColor: colors.warning, backgroundColor: colors.warningBg, borderRadius: radius.m, padding: space.m, gap: 4 },
  correctingTitle: { color: colors.warning, fontSize: type.lead, fontWeight: '800' },
  table: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, backgroundColor: colors.card, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
  tableName: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  tableResult: { color: colors.muted, fontSize: type.body, fontWeight: '700', textAlign: 'right', maxWidth: '45%' },
  tableMedal: { color: colors.ink },
  clubRow: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginVertical: 4, backgroundColor: colors.card },
  search: { borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, fontSize: type.body, color: colors.ink, backgroundColor: colors.card, marginBottom: space.s },
}));
