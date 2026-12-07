import React, { useMemo, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import type { AppData } from '../sync';
import { foregroundOn } from '../theme';
import { entityName } from '../types';
import { live } from '../archive';
import { Button, CounterTile, date, Empty, longDay, makeStyles, radius, Row, Section, space, time, type, useUiTheme } from '../ui';
import { greeting, homeLessons, LessonCard, roleLabel, unassignedCount, unsentCount } from './model';
import { cancelledText } from '../schedule/daysOff';
import { outstandingLessons } from '../notifications/attendanceReminderRules';

type Props = {
  data: AppData;
  now?: Date;
  onMarkAttendance: (card: LessonCard) => void;
  onOpenAttendance: () => void;
  onReviewLesson?: (target: { lessonId: string; groupId: string }) => void;
  onOpenUnassigned: () => void;
  onOpenSync: () => void;
  onNewAthlete: () => void;
  onOpenPayments: () => void;
  onOpenEvents: () => void;
};

/** «Сегодня»: today's lessons of my groups, what needs attention, frequent actions. */
export function TodayScreen({ data, now = new Date(), onMarkAttendance, onOpenAttendance, onReviewLesson, onOpenUnassigned, onOpenSync, onNewAthlete, onOpenPayments, onOpenEvents }: Props) {
  const s = useStyles();
  const { width } = useWindowDimensions();
  const wide = width >= 960;
  const [showAllUnfinished, setShowAllUnfinished] = useState(false);
  // 0.8.2: the screen stays mounted under the attendance overlay; recompute only when the data changes or a minute passes.
  const minute = Math.floor(now.getTime() / 60000);
  const { today, upcoming } = useMemo(() => homeLessons(data.collections, data.staff, data.outbox, data.idMappings, now), [data.collections, data.staff, data.outbox, data.idMappings, minute]);
  const unfinished = useMemo(() => outstandingLessons(data.collections, data.staff, now.getTime()), [data.collections, data.staff, minute]);
  const editor = data.staff.role !== 'coach';
  const hasGroups = live(data.collections.groups).length > 0;
  const heroIndex = today.findIndex(c => c.state !== 'past' && !c.cancelled);
  const hero = today[heroIndex];
  const orderedToday = hero ? [hero, ...today.filter(card => card !== hero)] : today;
  const unassigned = editor ? unassignedCount(data.collections) : 0;

  return <View>
    <Text style={s.hello}>{greeting(now)}!</Text>
    <Text style={s.who}>{data.staff.fullName}</Text>
    <Text style={s.meta}>{roleLabel(data.staff.role)}. Сегодня {longDay(now)}.</Text>

    <Section title="Занятия сегодня" count={today.length || undefined}>
      {!hasGroups ? <Empty title="У вас пока нет групп" detail="Руководитель клуба назначит вам группы. После этого потяните экран вниз, чтобы обновить данные." />
        : today.length ? <View style={wide ? s.grid : undefined}>{orderedToday.map((card) => <View key={String(card.lesson.id)} style={wide ? s.gridItem : undefined}><LessonTile card={card} hero={card === hero} now={now} onPress={() => onMarkAttendance(card)} /></View>)}</View>
          : <Empty title="Сегодня занятий нет" detail="Занятия появляются из расписания группы. Вы можете добавить занятие вручную на экране «Все занятия и группы»." action="Все занятия и группы" onAction={onOpenAttendance} />}
      {upcoming.length ? <>
        <Text style={s.subhead}>Ближайшие занятия</Text>
        <View style={wide ? s.grid : undefined}>{upcoming.map(card => <View key={String(card.lesson.id)} style={wide ? s.gridItem : undefined}><LessonTile card={card} hero={false} now={now} showDay onPress={() => onMarkAttendance(card)} /></View>)}</View>
      </> : null}
      {hasGroups && today.length ? <Button title="Все занятия и группы" kind="quiet" icon="list" onPress={onOpenAttendance} style={wide ? { alignSelf: 'flex-start' } : undefined} /> : null}
    </Section>

    {unfinished.length ? <Section title="Требует отметок" count={unfinished.length}>
      {(showAllUnfinished ? unfinished : unfinished.slice(0, 3)).map(target => {
        const lesson = data.collections.lessons?.find(row => String(row.id) === target.lessonId);
        const group = data.collections.groups?.find(row => String(row.id) === target.groupId);
        return <Row key={target.lessonId} testID={`attendance-overdue-${target.lessonId}`} icon="warning"
          title={`${group ? entityName(group) : 'Занятие'} · ${date(lesson?.startsAt)} ${time(lesson?.startsAt)}`}
          subtitle={target.missing ? `Без отметки: ${target.missing}. Откройте занятие и заполните посещение.` : 'Укажите, проводилось ли занятие.'}
          onPress={() => onReviewLesson ? onReviewLesson(target) : onOpenAttendance()} />;
      })}
      {unfinished.length > 3 ? <Button title={showAllUnfinished ? 'Свернуть список' : `Показать все (${unfinished.length})`} kind="quiet" onPress={() => setShowAllUnfinished(v => !v)} /> : null}
    </Section> : null}

    <Section title="Требует внимания">
      <View style={s.tiles}>
        {editor ? <CounterTile testID="today-unassigned" label="Без группы" value={unassigned} hint="Нужно назначить группу" tone="warning" onPress={onOpenUnassigned} /> : null}
        <CounterTile label="Ждут отправки" value={unsentCount(data)} hint="Ещё не дошли до сервера" tone="warning" onPress={onOpenSync} />
        <CounterTile label="Требуют решения" value={data.conflicts.length} hint="Сервер не принял изменения" tone="error" onPress={onOpenSync} />
      </View>
    </Section>

    <Section title="Быстрые действия">
      <Row icon="today" title="Отметить посещение" subtitle="Выбрать группу и занятие" onPress={onOpenAttendance} />
      {editor ? <Row testID="today-add-athlete" icon="athletes" title="Добавить спортсмена" subtitle="Новая семья и ребёнок" onPress={onNewAthlete} /> : null}
      {/* 0.8.5: the tab takes subscriptions and equipment too, not only event bills. */}
      <Row icon="payments" title="Принять оплату" subtitle="Абонемент, экипировка, счета" onPress={onOpenPayments} />
      <Row icon="events" title="Турниры и сборы" subtitle="Заявки и результаты" onPress={onOpenEvents} />
    </Section>
  </View>;
}

function startsIn(card: LessonCard, now: Date): string {
  if (card.state === 'now') return 'Идёт сейчас';
  if (card.state === 'past') return card.conducted ? 'Проведено' : 'Прошло';
  const minutes = Math.round((card.start.getTime() - now.getTime()) / 60000);
  if (minutes < 60) return `Начнётся через ${Math.max(1, minutes)} мин`;
  if (minutes < 180) { const h = Math.floor(minutes / 60); const m = minutes % 60; return `Начнётся через ${h} ч${m ? ` ${m} мин` : ''}`; }
  return 'Сегодня';
}

function LessonTile({ card, hero, now, showDay, onPress }: { card: LessonCard; hero: boolean; now: Date; showDay?: boolean; onPress: () => void }) {
  const s = useStyles();
  const { width } = useWindowDimensions();
  const wide = width >= 960;
  const [showAllUnfinished, setShowAllUnfinished] = useState(false);
  const { accent, secondary, colors } = useUiTheme();
  const fg = hero ? foregroundOn(accent) : colors.ink;
  const sub = hero ? fg : colors.muted;
  const title = card.group ? entityName(card.group) : 'Группа';
  const individual = !!card.lesson.athleteId;
  const status = showDay ? `${longDay(card.start).split(',')[0]}, ${date(card.start)}` : startsIn(card, now);
  const progress = card.cancelled ? cancelledText(card.lesson) : card.total ? `Заполнено ${card.filled} из ${card.total} · Были: ${card.present}` : 'В группе нет спортсменов';
  // 0.7.0: a cancelled lesson stays in the list, muted, with its reason; it opens the lesson to restore it.
  return <View style={[s.tile, hero ? { backgroundColor: accent, borderColor: accent } : null, card.state === 'past' && !hero ? s.pastTile : null, card.cancelled ? s.cancelledTile : null]}>
    {hero ? <View style={[s.beltTip, { backgroundColor: secondary }]} /> : null}
    <View style={s.tileTop}>
      <Text style={[s.status, { color: sub }, hero && { fontWeight: '800' }]}>{status}</Text>
      {card.cancelled ? <Text style={[s.status, { color: colors.danger }]}>Отменено</Text> : card.conducted ? <Text style={[s.status, { color: sub }]}>Тренер отметил</Text> : null}
    </View>
    <View style={s.timeRow}>
      <Text style={[s.time, { color: fg }, !hero && s.timeSmall]}>{time(card.start)}</Text>
      <Text style={[s.until, { color: sub }]}>до {time(card.end)}</Text>
    </View>
    <Text style={[s.group, { color: fg }]}>{title}{individual ? ', индивидуально' : ''}</Text>
    {card.place ? <Text style={[s.place, { color: sub }]}>{entityName(card.place)}</Text> : null}
    <Text style={[s.progress, { color: sub }]}>{progress}</Text>
    {card.cancelled ? <Button testID={`lesson-card-${String(card.lesson.groupId)}-open`} title="Открыть занятие" kind="quiet" onPress={onPress} style={{ marginTop: space.s }} />
      : hero
      ? <Button testID={`lesson-card-${String(card.lesson.groupId)}-mark`} title="Отметить посещение" icon="check" large onPress={onPress} accent={colors.card} style={{ marginTop: space.m }} />
      : <Button testID={`lesson-card-${String(card.lesson.groupId)}-mark`} title="Отметить посещение" kind="outline" icon="check" onPress={onPress} style={{ marginTop: space.s }} />}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  hello: { color: colors.ink, fontSize: 30, lineHeight: 36, fontWeight: '800' },
  who: { color: colors.ink, fontSize: type.lead, fontWeight: '700', marginTop: 6 },
  meta: { color: colors.muted, fontSize: type.body, lineHeight: 22, marginTop: 2 },
  subhead: { color: colors.ink, fontSize: type.lead, fontWeight: '800', marginTop: space.l, marginBottom: 2 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.m, marginTop: 4 },
  gridItem: { width: '48.5%', flexGrow: 1, minWidth: 300 },
  tile: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: space.l, paddingLeft: space.xl, marginVertical: 6, overflow: 'hidden' },
  pastTile: { backgroundColor: colors.page },
  cancelledTile: { backgroundColor: colors.page, opacity: .75 },
  beltTip: { position: 'absolute', left: 0, top: 22, width: 6, height: 52, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  tileTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  status: { fontSize: type.small, fontWeight: '700' },
  timeRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 4 },
  time: { fontSize: type.display, lineHeight: 46, fontWeight: '800', fontVariant: ['tabular-nums'], letterSpacing: -.5 },
  timeSmall: { fontSize: 28, lineHeight: 34 },
  until: { fontSize: type.body, fontWeight: '600', fontVariant: ['tabular-nums'] },
  group: { fontSize: type.title, fontWeight: '800', marginTop: 2 },
  place: { fontSize: type.body, marginTop: 2 },
  progress: { fontSize: type.body, fontWeight: '600', marginTop: 8 },
}));
