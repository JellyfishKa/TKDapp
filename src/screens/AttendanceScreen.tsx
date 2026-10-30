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
import { isCancelled } from '../lessonRules';
import { canAddGuests, GuestCandidate, guestPayload, GuestRow } from '../guestVisits';
import { GuestPicker } from './GuestPicker';
import { Entity, entityName, sameId } from '../types';
import { live } from '../archive';
import { Button, date, Empty, Icon, id, makeStyles, radius, ScreenHeader, Section, time, tint, touch, type, useUiTheme } from '../ui';
import type { Attendance } from './model';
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
    if (!selected || done.current === target) return;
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
  const { selectedGroupEntity, visibleLessons, activeLesson, roster, presentFor, attendanceVersionFor, guests } = view;
  const [guestPicker, setGuestPicker] = useState(false);
  const presentCount = roster.filter(presentFor).length;
  const groupId = selectedGroupEntity ? id(selectedGroupEntity) : '';
  const lessonId = activeLesson ? id(activeLesson) : '';
  const groupRow = useScrollToSelected(groupId, 'open');
  const lessonRow = useScrollToSelected(lessonId, groupId);

  function tap(athlete: Entity, present: boolean) {
    if (!activeLesson) return;
    // add() shows the tick at once, undoes it and tells the person if the phone could not save the tap.
    add('attendance.upsert', { lessonId: activeLesson.id, athleteId: athlete.id, present: !present }, attendanceVersionFor(athlete) || { id: 'new', version: 0 })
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
      <ScreenHeader title="Посещение" purpose="Выберите группу и занятие, затем нажимайте на имена тех, кто пришёл." onBack={onBack} />
    </View>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      {groups.length === 0 ? <Empty title="У вас пока нет групп" detail="Руководитель клуба назначит вам группы. После этого обновите данные: потяните вниз экран «Сегодня»." /> : <>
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

        <Section title="Занятие" hint={visibleLessons.length ? 'Первым стоит текущее или последнее прошедшее занятие, дальше — ближайшие по времени. Прокрутите вправо, чтобы найти другое.' : undefined}>
          {visibleLessons.length ? <ScrollView ref={lessonRow.ref} horizontal showsHorizontalScrollIndicator={false} style={s.row} contentContainerStyle={s.rowContent}>
            {visibleLessons.map(l => {
              const value = id(l); const chosen = sameId(activeLesson?.id, l.id);
              return <Pressable key={value} onLayout={lessonRow.onItemLayout(value)} accessibilityRole="radio" accessibilityState={{ checked: chosen }} accessibilityLabel={`${date(l.startsAt)}, ${time(l.startsAt)}, ${l.athleteId ? 'индивидуальное' : 'группа'}${isCancelled(l) ? ', отменено' : ''}`}
                onPress={() => { lessonRow.skipNext(value); onSelectLesson(value); }} style={[s.lessonChip, chosen && { borderColor: accent, backgroundColor: tint(accent, .1) }, isCancelled(l) && s.cancelledChip]}>
                <Text style={s.lessonDay}>{date(l.startsAt)}</Text>
                <Text style={s.lessonTime}>{time(l.startsAt)}</Text>
                <Text style={[s.lessonKind, isCancelled(l) && { color: colors.danger }]}>{isCancelled(l) ? 'Отменено' : l.athleteId ? 'Индивидуально' : 'Группа'}</Text>
              </Pressable>;
            })}
          </ScrollView> : <Empty title="Занятий пока нет" detail="Добавьте занятие кнопкой ниже, чтобы отметить посещение." />}
          <View style={s.addRow}>
            <Button title="Добавить занятие" kind="outline" icon="plus" onPress={() => openForm('lesson')} style={{ flex: 1 }} />
            <Button title="Индивидуальное" kind="outline" icon="plus" onPress={() => openForm('individualLesson')} style={{ flex: 1 }} />
          </View>
        </Section>

        {activeLesson ? <LessonEditPanel key={`edit:${id(activeLesson)}`} lesson={activeLesson} attendance={data.collections.attendance || []} collections={data.collections} staff={data.staff} onCommand={add} /> : null}
        {activeLesson ? <LessonCancelPanel key={`cancel:${id(activeLesson)}`} lesson={activeLesson} attendance={data.collections.attendance || []} onCommand={add} /> : null}
        {/* 0.7.0: a cancelled lesson takes no trainer mark and no attendance. */}
        {activeLesson && !isCancelled(activeLesson) ? <>
          <TrainerMark key={id(activeLesson)} lesson={activeLesson} staff={data.staff} accent={accent} onCommand={add} collections={data.collections} loadStaff={loadStaff} />
          <Section title={activeLesson.athleteId ? 'Спортсмен' : 'Кто пришёл'} hintTestID="attendance-counter" hint={roster.length ? `Отмечены ${presentCount} из ${roster.length}. Нажмите на имя ещё раз, чтобы снять отметку.` : undefined}>
            {roster.length ? roster.map(a => {
              const present = presentFor(a);
              return <Pressable key={id(a)} testID={`attendance-athlete-${id(a)}`} accessibilityRole="checkbox" accessibilityState={{ checked: present }} accessibilityLabel={entityName(a)} onPress={() => tap(a, present)} style={({ pressed }) => [s.person, present && { borderColor: tint(accent, .5), backgroundColor: tint(accent, .07) }, pressed && { opacity: .8 }]}>
                <View style={[s.check, present && { backgroundColor: accent, borderColor: accent }]}>{present ? <Icon name="check" color={foregroundOn(accent)} size={20} /> : null}</View>
                <View style={{ flex: 1 }}>
                  <Text style={s.name}>{entityName(a)}</Text>
                  <Text style={[s.state, present && { color: colors.ink }]}>{present ? 'Пришёл' : 'Не отмечен'}</Text>
                </View>
              </Pressable>;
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
  person: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10, marginVertical: 4, borderRadius: radius.m, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  check: { width: 34, height: 34, borderWidth: 2, borderColor: colors.lineStrong, borderRadius: radius.s, alignItems: 'center', justifyContent: 'center' },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  state: { color: colors.muted, fontSize: type.small, marginTop: 2 },
  guestLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  guestChip: { color: colors.info, backgroundColor: colors.infoBg, fontSize: type.caption, fontWeight: '700', borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  unpaid: { color: colors.warning, backgroundColor: colors.warningBg, alignSelf: 'flex-start', fontSize: type.small, fontWeight: '700', borderRadius: radius.s, paddingHorizontal: 6, paddingVertical: 2, marginTop: 4, overflow: 'hidden' },
}));
