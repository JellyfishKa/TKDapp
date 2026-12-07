import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LayoutChangeEvent, Pressable, ScrollView, Text, View } from 'react-native';
import type { AppData } from '../sync';
import { foregroundOn } from '../theme';
import { GroupCoaches } from '../staff/StaffScreen';
import { refreshToken } from '../api';
import { getSession, saveSession, sessionEpoch } from '../local';
import { fetchStaff } from '../staff/staffApi';
import { TrainerMark } from '../TrainingManagement';
import { LessonCancelPanel } from '../schedule/LessonCancel';
import { LessonEditPanel } from '../schedule/LessonEditPanel';
import { cancelledLessonLabel } from '../schedule/daysOff';
import { isCancelled } from '../lessonRules';
import { canAddGuests, GuestCandidate, guestPayload, GuestRow } from '../guestVisits';
import { GuestPicker } from './GuestPicker';
import { Entity, entityName, sameId } from '../types';
import { live } from '../archive';
import { Button, date, dateInputError, dateInputToIso, Empty, Field, Icon, id, makeStyles, maskDateInput, periodLabel, radius, ScreenHeader, Section, time, tint, touch, type, useUiTheme } from '../ui';
import { localDateKey } from '../schedule/scheduleSync';
import { defaultLesson, unfinishedLessons, type Attendance } from './model';
import type { AddCommand, OpenForm } from './shared';

type Props = {
  data: AppData;
  view: Attendance;
  onSelectGroup: (groupId: string) => void;
  onSelectLesson: (lessonId: string) => void;
  add: AddCommand;
  openForm: OpenForm;
  onBack: () => void;
};

/** Full staff list for «Провёл другой тренер» (online only); renews an expired token once, like the Excel exports. */
async function loadStaff() {
  // 0.8.3: read before the session, so a renewal answered after «Выйти» is not written back.
  const epoch = sessionEpoch();
  const session = await getSession();
  if (!session) throw new Error('Войдите в приложение снова');
  try { return await fetchStaff(session.base, session.token); }
  catch (error) {
    if ((error as Error & { status?: number }).status !== 401 || !session.refreshToken) throw error;
    const renewed = await refreshToken(session.base, session.refreshToken, epoch);
    await saveSession(session.base, renewed.token, undefined, epoch);
    return fetchStaff(session.base, renewed.token);
  }
}

/**
 * Scrolls a horizontal chip row so the selected chip is visible. It scrolls once per `scope` (e.g. when the screen
 * opens, or when another group brings a new lesson list), not after the person taps a chip they can already see.
 */
function useScrollToSelected(selected: string, scope: string) {
  const ref = useRef<ScrollView>(null);
  const positions = useRef(new Map<string, number>());
  const done = useRef<string | null>(null);
  const target = `${scope}|${selected}`;
  const tryScroll = useCallback(() => {
    if (!selected) { done.current = null; return; }
    if (done.current === target) return;
    const x = positions.current.get(selected);
    if (x === undefined) return;
    done.current = target;
    ref.current?.scrollTo({ x: Math.max(0, x - 16), animated: false });
  }, [selected, target]);
  useEffect(() => { tryScroll(); }, [tryScroll]);
  const onItemLayout = (key: string) => (event: LayoutChangeEvent) => {
    positions.current.set(key, event.nativeEvent.layout.x);
    if (key === selected) tryScroll();
  };
  /** Call before a selection made by a tap: that chip is already on screen. */
  const skipNext = (key: string) => { done.current = `${scope}|${key}`; };
  return { ref, onItemLayout, skipNext };
}

/** Attendance flow (group → lesson → tap names). Same commands as before: attendance.upsert and lesson.conducted. */
export function AttendanceScreen({ data, view, onSelectGroup, onSelectLesson, add, openForm, onBack }: Props) {
  const s = useStyles();
  const { accent, colors } = useUiTheme();
  const groups = live(data.collections.groups);
  const { selectedGroupEntity, visibleLessons, activeLesson: selectedLesson, roster, presentFor, filledFor, attendanceVersionFor, guests } = view;
  const monthOf = (value: unknown) => { const day = new Date(String(value)); return Number.isNaN(day.getTime()) ? '' : localDateKey(day).slice(0, 7); };
  const [month, setMonth] = useState(() => monthOf(selectedLesson?.startsAt) || localDateKey(new Date()).slice(0, 7));
  const [onlyUnfinished, setOnlyUnfinished] = useState(false);
  const [historyDay, setHistoryDay] = useState('');
  const monthLessons = visibleLessons.filter(lesson => monthOf(lesson.startsAt) === month);
  const unfinished = unfinishedLessons(monthLessons);
  const reviewIds = new Set(unfinished.map(lesson => String(lesson.id)));
  const shownLessons = onlyUnfinished ? monthLessons.filter(lesson => reviewIds.has(String(lesson.id))) : monthLessons;
  const activeLesson = selectedLesson && shownLessons.some(lesson => sameId(lesson.id, selectedLesson.id)) ? selectedLesson : undefined;
  const historyIso = dateInputToIso(historyDay);
  const historyValid = !!historyIso && historyIso <= localDateKey(new Date());
  const [guestPicker, setGuestPicker] = useState(false);
  const [panel, setPanel] = useState<'picker' | 'manage' | null>(null);
  const showPicker = !activeLesson || panel === 'picker';
  const summary = activeLesson && selectedGroupEntity
    ? [entityName(selectedGroupEntity), date(activeLesson.startsAt), time(activeLesson.startsAt), isCancelled(activeLesson) ? cancelledLessonLabel(activeLesson) : ''].filter(Boolean).join(' · ')
    : 'Выберите группу и занятие.';
  const presentCount = roster.filter(presentFor).length;
  const filledCount = roster.filter(filledFor).length;
  const fillRatio = roster.length ? Math.round((filledCount / roster.length) * 100) : 0;
  const groupId = selectedGroupEntity ? id(selectedGroupEntity) : '';
  const lessonId = activeLesson ? id(activeLesson) : '';
  const groupRow = useScrollToSelected(showPicker ? groupId : '', 'open');
  const lessonRow = useScrollToSelected(showPicker ? lessonId : '', groupId);
  useEffect(() => { if (selectedLesson) setMonth(monthOf(selectedLesson.startsAt)); }, [selectedLesson?.id]);
  function chooseMonth(delta: number) {
    const [year, number] = month.split('-').map(Number);
    const target = localDateKey(new Date(year, number - 1 + delta, 1)).slice(0, 7);
    setMonth(target); setOnlyUnfinished(false);
    const first = defaultLesson(visibleLessons.filter(lesson => monthOf(lesson.startsAt) === target));
    if (first) onSelectLesson(String(first.id));
  }
  function toggleReview() {
    const next = !onlyUnfinished;
    setOnlyUnfinished(next);
    if (next && unfinished.length) onSelectLesson(String(unfinished[0].id));
  }

  function tap(athlete: Entity, present: boolean) {
    saveMark(athlete, !present);
  }
  function saveMark(athlete: Entity, present: boolean) {
    if (!activeLesson) return;
    // add() shows the tick at once, undoes it and tells the person if the phone could not save the tap.
    add('attendance.upsert', { lessonId: activeLesson.id, athleteId: athlete.id, present }, attendanceVersionFor(athlete) || { id: 'new', version: 0 })
      .catch(() => { /* Already reported by add(). */ });
  }
  // 0.8.0 guests: the same attendance.upsert with guest: true (the server checks the athlete and the lesson).
  function tapGuest(guest: GuestRow) {
    if (!activeLesson) return;
    add('attendance.upsert', guestPayload(activeLesson.id, guest, !presentFor({ id: guest.id })), guest.mark).catch(() => { /* Already reported by add(). */ });
  }
  function addGuest(guest: GuestCandidate) {
    if (!activeLesson) return;
    setGuestPicker(false);
    add('attendance.upsert', guestPayload(activeLesson.id, guest, true), { id: 'new', version: 0 }).catch(() => { /* Already reported by add(). */ });
  }

  return <View style={s.screen}>
    <View style={s.header}>
      <ScreenHeader title="Посещение" purpose={summary} onBack={onBack} />
    </View>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      {groups.length === 0 ? <Empty title="У вас пока нет групп" detail="Руководитель клуба назначит вам группы. После этого обновите данные: потяните вниз экран «Сегодня»." /> : <>
        {activeLesson ? <View style={s.lessonBar}>
          <View style={s.lessonBarTop}>
            <View style={{ flex: 1 }}>
              <Text style={s.lessonBarTitle}>{selectedGroupEntity ? entityName(selectedGroupEntity) : 'Занятие'}</Text>
              <Text style={s.lessonBarMeta}>{[date(activeLesson.startsAt), time(activeLesson.startsAt), isCancelled(activeLesson) ? cancelledLessonLabel(activeLesson) : activeLesson.athleteId ? 'Индивидуально' : ''].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={s.lessonBarActions}>
              <Pressable accessibilityRole="button" onPress={() => setPanel(showPicker ? null : 'picker')} style={[s.miniBtn, showPicker && { borderColor: accent, backgroundColor: tint(accent, 0.1) }]}>
                <Text style={[s.miniBtnText, showPicker && { color: colors.ink }]}>{showPicker ? 'Скрыть' : 'Сменить'}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setPanel(panel === 'manage' ? null : 'manage')} style={[s.miniBtn, panel === 'manage' && { borderColor: accent, backgroundColor: tint(accent, 0.1) }]}>
                <Text style={[s.miniBtnText, panel === 'manage' && { color: colors.ink }]}>{panel === 'manage' ? 'Скрыть' : 'Действия'}</Text>
              </Pressable>
            </View>
          </View>
          {!isCancelled(activeLesson) && roster.length > 0 ? <View style={s.progressWrap}>
            <View style={s.progressTrack}><View style={[s.progressFill, { width: `${fillRatio}%`, backgroundColor: accent }]} /></View>
            <Text testID="attendance-counter" style={s.progressText}>Заполнено {filledCount} из {roster.length} · Были: {presentCount}</Text>
          </View> : null}
        </View> : null}
        {showPicker ? <>
          <Text style={s.chipsLabel}>Группа</Text>
          <ScrollView ref={groupRow.ref} horizontal showsHorizontalScrollIndicator={false} style={s.row} contentContainerStyle={s.rowContent}>
            {groups.map(g => {
              const value = id(g); const chosen = value === groupId;
              return <Pressable key={value} onLayout={groupRow.onItemLayout(value)} accessibilityRole="radio" accessibilityState={{ checked: chosen }}
                onPress={() => { groupRow.skipNext(value); onSelectGroup(value); onSelectLesson(''); }}
                style={[s.groupChip, chosen && { backgroundColor: accent, borderColor: accent }]}>
                <Text style={[s.groupChipText, chosen && { color: foregroundOn(accent) }]}>{entityName(g)}</Text>
              </Pressable>;
            })}
          </ScrollView>
          {selectedGroupEntity ? <GroupCoaches groupId={selectedGroupEntity.id} collections={data.collections} /> : null}

          <Section title="Занятие" hint="Выберите месяц и занятие. Прошедшие занятия можно дополнить задним числом.">
            <Text accessibilityRole="header" style={s.chipsLabel}>{periodLabel(month, true)}</Text>
            <View style={s.addRow}>
              <Button title="Предыдущий месяц" kind="quiet" style={{ flex: 1 }} onPress={() => chooseMonth(-1)} />
              <Button title="Следующий месяц" kind="quiet" style={{ flex: 1 }} onPress={() => chooseMonth(1)} />
            </View>
            <Button title={onlyUnfinished ? 'Показать все занятия' : `Нужно уточнить проведение: ${unfinished.length}`} kind="outline" disabled={!onlyUnfinished && !unfinished.length} onPress={toggleReview} />
            {shownLessons.length ? <ScrollView ref={lessonRow.ref} horizontal showsHorizontalScrollIndicator={false} style={s.row} contentContainerStyle={s.rowContent}>
              {shownLessons.map(l => {
                const value = id(l); const chosen = sameId(activeLesson?.id, l.id);
                return <Pressable key={value} onLayout={lessonRow.onItemLayout(value)} accessibilityRole="radio" accessibilityState={{ checked: chosen }} accessibilityLabel={`${date(l.startsAt)}, ${time(l.startsAt)}, ${l.athleteId ? 'индивидуальное' : 'группа'}${isCancelled(l) ? ', отменено' : ''}`}
                  onPress={() => { lessonRow.skipNext(value); onSelectLesson(value); setPanel(null); }} style={[s.lessonChip, chosen && { borderColor: accent, backgroundColor: tint(accent, .1) }, isCancelled(l) && s.cancelledChip]}>
                  <Text style={s.lessonDay}>{date(l.startsAt)}</Text>
                  <Text style={s.lessonTime}>{time(l.startsAt)}</Text>
                  <Text style={[s.lessonKind, isCancelled(l) && { color: colors.danger }]}>{isCancelled(l) ? cancelledLessonLabel(l) : l.athleteId ? 'Индивидуально' : 'Группа'}</Text>
                </Pressable>;
              })}
            </ScrollView> : <Empty title={onlyUnfinished ? 'Все занятия разобраны' : 'В этом месяце занятий пока нет'} detail={onlyUnfinished ? 'Можно вернуться к полному списку.' : 'Добавьте фактическую дату занятия ниже.'} />}
            <View style={s.addRow}>
              <Button title="Добавить занятие" kind="outline" icon="plus" onPress={() => openForm('lesson')} style={{ flex: 1 }} />
              <Button title="Индивидуальное" kind="outline" icon="plus" onPress={() => openForm('individualLesson')} style={{ flex: 1 }} />
            </View>
            <Field label="Дата пропущенного занятия" value={historyDay} onChangeText={value => setHistoryDay(maskDateInput(value))} keyboardType="numeric" maxLength={10} placeholder="ДД.ММ.ГГГГ"
              error={historyDay.trim() && !historyIso ? dateInputError : historyIso && !historyValid ? 'Укажите сегодняшнюю или прошедшую дату.' : undefined} />
            <Button title="Добавить занятие на эту дату" kind="outline" disabled={!historyValid} onPress={() => openForm('lesson', { lessonDay: historyDay })} />
          </Section>
        </> : null}

        {activeLesson && panel === 'manage' ? <LessonEditPanel key={`edit:${id(activeLesson)}`} lesson={activeLesson} attendance={data.collections.attendance || []} collections={data.collections} staff={data.staff} onCommand={add} /> : null}
        {activeLesson && (panel === 'manage' || isCancelled(activeLesson)) ? <LessonCancelPanel key={`cancel:${id(activeLesson)}`} lesson={activeLesson} attendance={data.collections.attendance || []} onCommand={add} /> : null}
        {/* 0.7.0: a cancelled lesson takes no trainer mark and no attendance. */}
        {activeLesson && !isCancelled(activeLesson) ? <>
          {panel === 'manage' ? <TrainerMark key={id(activeLesson)} lesson={activeLesson} staff={data.staff} accent={accent} onCommand={add} collections={data.collections} loadStaff={loadStaff} /> : null}
          <Section title={activeLesson.athleteId ? 'Спортсмен' : 'Кто пришёл'} hint={roster.length ? undefined : undefined}>
            {roster.length ? roster.map(a => {
              const present = presentFor(a);
              const marked = filledFor(a);
              const stateLabel = present ? 'Был' : marked ? 'Не был' : 'Нет отметки';
              return <View key={id(a)} style={[s.person, present && { borderColor: tint(accent, .5), backgroundColor: tint(accent, .07) }, !present && marked && { borderColor: tint(colors.danger, .35), backgroundColor: tint(colors.dangerBg, .6) }]}>
                <Pressable testID={`attendance-athlete-${id(a)}`} accessibilityRole="checkbox" accessibilityState={{ checked: present }} accessibilityLabel={`${entityName(a)} — ${stateLabel}`} onPress={() => tap(a, present)} style={({ pressed }) => [s.personMain, pressed && { opacity: .8 }]}>
                  <View style={[s.check, present && { backgroundColor: accent, borderColor: accent }, !present && marked && { borderColor: colors.danger }]}>
                    {present ? <Icon name="check" color={foregroundOn(accent)} size={20} /> : marked ? <Text style={[s.absentMark, { color: colors.danger }]}>×</Text> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.name}>{entityName(a)}</Text>
                    <Text style={[s.state, present && { color: colors.ink }, !present && marked && { color: colors.danger }]}>{stateLabel}</Text>
                  </View>
                </Pressable>
                {!marked ? <Pressable testID={`attendance-absent-${id(a)}`} accessibilityRole="button" accessibilityLabel={`Отметить отсутствие: ${entityName(a)}`} onPress={() => saveMark(a, false)} style={({ pressed }) => [s.absentBtn, pressed && { opacity: .7 }]}>
                  <Text style={s.absentBtnText}>Не был</Text>
                </Pressable> : null}
              </View>;
            }) : <Empty title="В группе нет спортсменов" detail={data.staff.role === 'coach' ? 'Попросите руководителя клуба добавить спортсменов в эту группу.' : 'Добавьте спортсменов в группу на вкладке «Спортсмены».'} />}
          </Section>
          {canAddGuests(activeLesson) ? <Section title="Гости" count={guests.length || undefined} hint="Спортсмены других групп и клубов: отрабатывают пропуск или тренируются дополнительно. В посещаемость группы не входят.">
            {guests.map(guest => {
              const present = presentFor({ id: guest.id });
              return <Pressable key={guest.id} testID={`guest-row-${guest.id}`} accessibilityRole="checkbox" accessibilityState={{ checked: present }} accessibilityLabel={`${guest.fullName}, гость`} onPress={() => tapGuest(guest)} style={({ pressed }) => [s.person, present && { borderColor: tint(accent, .5), backgroundColor: tint(accent, .07) }, pressed && { opacity: .8 }]}>
                <View style={[s.check, present && { backgroundColor: accent, borderColor: accent }]}>{present ? <Icon name="check" color={foregroundOn(accent)} size={20} /> : null}</View>
                <View style={{ flex: 1 }}>
                  <View style={s.guestLine}><Text style={[s.name, { flexShrink: 1 }]}>{guest.fullName}</Text><Text style={s.guestChip}>гость</Text></View>
                  <Text style={[s.state, present && { color: colors.ink }]}>{[present ? 'Пришёл' : 'Не отмечен', guest.clubName].filter(Boolean).join(' · ')}</Text>
                  {guest.monthPaid === false ? <Text testID="guest-unpaid-warning" style={s.unpaid}>Месяц не оплачен</Text> : null}
                </View>
              </Pressable>;
            })}
            {guestPicker ? <GuestPicker collections={data.collections} lesson={activeLesson} onPick={addGuest} onClose={() => setGuestPicker(false)} />
              : <Button title="Добавить гостя" kind="outline" icon="plus" onPress={() => setGuestPicker(true)} testID="attendance-add-guest" />}
          </Section> : null}
        </> : null}
      </>}
    </ScrollView>
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  screen: { flex: 1, backgroundColor: colors.page },
  // Fixed header: the list scrolls below it and never under the status bar (the route adds the top inset).
  header: { paddingHorizontal: 16, paddingTop: 8, backgroundColor: colors.page, borderBottomWidth: 1, borderBottomColor: colors.line },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  chipsLabel: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginTop: 8 },
  row: { flexGrow: 0, marginVertical: 8 },
  rowContent: { gap: 8, paddingRight: 8 },
  groupChip: { minHeight: touch, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 16 },
  groupChipText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  lessonChip: { borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card, borderRadius: radius.m, paddingVertical: 10, paddingHorizontal: 14, minWidth: 96, minHeight: 72 },
  lessonDay: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  lessonTime: { color: colors.ink, fontSize: type.lead, fontWeight: '800', marginTop: 2, fontVariant: ['tabular-nums'] },
  lessonKind: { color: colors.muted, fontSize: type.caption, marginTop: 2 },
  cancelledChip: { opacity: .6, backgroundColor: colors.page },
  addRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  lessonBar: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: 14, marginTop: 10 },
  lessonBarTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lessonBarTitle: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  lessonBarMeta: { color: colors.muted, fontSize: type.small, marginTop: 2 },
  lessonBarActions: { flexDirection: 'row', gap: 6 },
  miniBtn: { minHeight: 40, paddingHorizontal: 12, borderRadius: radius.s, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.page, justifyContent: 'center', alignItems: 'center' },
  miniBtnText: { color: colors.muted, fontSize: type.caption, fontWeight: '700' },
  progressWrap: { marginTop: 10 },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: colors.page, overflow: 'hidden' },
  progressFill: { height: 6, borderRadius: 3 },
  progressText: { color: colors.muted, fontSize: type.small, fontWeight: '600', marginTop: 6, fontVariant: ['tabular-nums'] },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 58, paddingLeft: 14, paddingRight: 10, paddingVertical: 8, marginVertical: 4, borderRadius: radius.m, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  personMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  check: { width: 32, height: 32, borderWidth: 2, borderColor: colors.lineStrong, borderRadius: radius.s, alignItems: 'center', justifyContent: 'center' },
  absentMark: { fontSize: 22, lineHeight: 24, fontWeight: '800' },
  absentBtn: { minHeight: 40, paddingHorizontal: 12, borderRadius: radius.s, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.page, justifyContent: 'center', alignItems: 'center' },
  absentBtnText: { color: colors.muted, fontSize: type.small, fontWeight: '700' },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  state: { color: colors.muted, fontSize: type.small, marginTop: 2 },
  guestLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  guestChip: { color: colors.info, backgroundColor: colors.infoBg, fontSize: type.caption, fontWeight: '700', borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  unpaid: { color: colors.warning, backgroundColor: colors.warningBg, alignSelf: 'flex-start', fontSize: type.small, fontWeight: '700', borderRadius: radius.s, paddingHorizontal: 6, paddingVertical: 2, marginTop: 4, overflow: 'hidden' },
}));
