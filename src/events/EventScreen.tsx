import React, { useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { EventTools } from '../EventTools';
import { getMeta } from '../local';
import { localIdFor } from '../offlineQueue';
import { featureOn } from '../license';
import type { Navigation } from '../navigation';
import { ApplicationSize } from '../screens/LicenseScreen';
import { entryStatusLabel } from '../screens/model';
import type { AppData } from '../sync';
import { asText, Entity, entityName, sameId } from '../types';
import { Button, confirmAction, date, Empty, id, makeStyles, Notice, radius, Row, ScreenHeader, Section, space, touch, type, useBlockStyles, useUiTheme } from '../ui';
import { showAlert } from '../ui/dialog';
import { buildEventArchive } from './eventArchive';
import { eventLevelLabel, festivalDisciplinesOf } from './eventLevel';
import { archivePending, campSeats, competitionEntries, entryActions, eventHeaderLines, eventMenu, guardianConfirmedByText, pendingEntryIds, remapEventRoute } from './eventList';
import { DISCIPLINE_LABELS, buildEntryWithdraw, buildGuardianConfirm, canEditApplication, deadlinePassed } from './entryRules';
import { entryCandidates, eventOwnerLine } from './federationEvents';
import { LateEntryPanel } from './LateEntryPanel';
import { lateRequestsFor } from './lateEntries';
import { placesHintVisible, resultsOpen } from './resultRules';
import { DeadlineDrops, TripInvitePanel } from './TripPanels';
import { activeEntries, parentsLinked } from './tripInvite';
import { WeightCategoriesPanel } from './WeightCategoriesPanel';
import { isEventArchived } from '../archive';
import { TournamentSchedulePanel } from './TournamentSchedulePanel';

type AddCommand = (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;
type Props = { eventId: string | number; data: AppData; add: AddCommand; nav: Navigation };

/** add() already tells the person when saving failed. */
const noop = () => {};

/**
 * Double-send lock of the screen's buttons (spec 5.4): a key is busy while its command is being queued and while a
 * command of that entry waits in the outbox.
 */
function useOnce(pending: Set<string>) {
  const locks = useRef(new Set<string>());
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [, rerender] = useState(0);
  const busy = (key: string) => locks.current.has(key) || pendingRef.current.has(key);
  const run = (key: string, send: () => Promise<void>) => {
    if (busy(key)) return;
    locks.current.add(key); rerender(n => n + 1);
    send().catch(noop).finally(() => { locks.current.delete(key); rerender(n => n + 1); });
  };
  return { busy, run };
}

/**
 * Opens a tournament or camp from its card. Tournaments give direct access to the schedule, application and results.
 * A created event is opened by its local id and moves to the server id after the sync.
 */
export function EventScreen({ eventId, data, add, nav }: Props) {
  const collections = data.collections;
  const event = (collections.events || []).find(row => sameId(row.id, eventId));
  const local = asText(eventId).startsWith('local:');
  useEffect(() => {
    if (event || !local) return;
    const known = data.idMappings?.[asText(eventId)];
    const move = (serverId: string) => nav.replaceStack(stack => remapEventRoute(stack, asText(eventId), serverId));
    if (known) { move(known); return; }
    void getMeta(`idmap:${asText(eventId)}`).then(mapped => { if (mapped) move(mapped); });
  }, [event, local, data]);

  if (!event) return <View>
    <ScreenHeader title="Турниры и сборы" onBack={nav.back} />
    {local && data.outbox.some(command => localIdFor(command.id) === asText(eventId)) ? <Notice tone="info" title="Сохраняем на телефоне…" detail="Мероприятие появится здесь через пару секунд." />
      : <Empty title="Не нашли это мероприятие" detail="Вернитесь назад и обновите данные. Возможно, его убрали в архив." />}
  </View>;
  return asText(event.type) === 'camp'
    ? <CampView key={id(event)} event={event} data={data} add={add} nav={nav} />
    : <CompetitionView key={id(event)} event={event} data={data} add={add} nav={nav} />;
}

type ViewProps = { event: Entity; data: AppData; add: AddCommand; nav: Navigation };

/** Pieces both screens share: names, the lock, the row buttons with their confirmations, archive / restore. */
function useEventActions({ event, data, add }: ViewProps) {
  const collections = data.collections;
  const pending = pendingEntryIds(data.outbox, data.applied);
  if (archivePending(data.outbox, event.id, data.applied)) pending.add('archive');
  const once = useOnce(pending);
  const latest = useRef(event);
  latest.current = event;
  const camp = asText(event.type) === 'camp';
  const athleteName = (athleteId: unknown) => {
    const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
    return athlete ? entityName(athlete) : `Спортсмен № ${asText(athleteId)}`;
  };
  const nameOf = (entry: Entity) => athleteName(entry.athleteId ?? entry.athlete_id);
  const send = (draft: ReturnType<typeof buildGuardianConfirm>, key: string) => {
    if (!draft.ok) { showAlert('Не получилось', draft.error); return; }
    once.run(key, () => add(draft.type, draft.payload, draft.entity));
  };
  function confirmForParent(entry: Entity) {
    const draft = buildGuardianConfirm(entry, { event });
    if (!draft.ok) { showAlert('Не получилось', draft.error); return; }
    confirmAction('Родитель подтвердил участие?', `Отметьте, только если родитель сказал вам, что ${nameOf(entry)} ${camp ? 'едет на сборы' : 'участвует'}. `
      + `В истории будет записано, что отметил тренер, а не родитель. Напоминания родителю прекратятся.${camp ? ' Место дадут, если оно есть, иначе — лист ожидания.' : ''}`,
      'Подтвердить', () => send(buildGuardianConfirm(entry, { event }), id(entry)), false);
  }
  function withdraw(entry: Entity) {
    const draft = buildEntryWithdraw(collections, entry, { role: data.staff.role, event });
    if (!draft.ok) { showAlert('Не получилось', draft.error); return; }
    confirmAction(camp ? 'Снять со сборов?' : 'Снять с заявки?',
      camp ? `${nameOf(entry)} больше не будет записан на сборы. Если место было подтверждено, оно освободится.`
        : `${nameOf(entry)} больше не будет в заявке турнира. Вернуть можно кнопкой «Добавить спортсмена в заявку».`,
      'Снять', () => send(buildEntryWithdraw(collections, entry, { role: data.staff.role, event }), id(entry)));
  }
  const verify = (entry: Entity) => once.run(id(entry), () => add('event.entry.verify', { entryId: entry.id }));
  function toggleArchive(archive: boolean) {
    const draft = buildEventArchive(data.staff, event, archive);
    if (!draft.ok) { showAlert('Не получилось', draft.error); return; }
    const what = camp ? 'сборы' : 'турнир';
    // Built again from the newest event on «Убрать в архив»: a second dialog opened by a fast double tap finds it sent.
    const go = () => {
      const fresh = buildEventArchive(data.staff, latest.current, archive);
      if (fresh.ok) once.run('archive', () => add(fresh.type, fresh.payload, fresh.entity));
    };
    if (archive) confirmAction(`Убрать ${what} в архив?`, `«${entityName(event)}» пропадёт из списка. Новые заявки${camp ? '' : ' и результаты'} будут закрыты. Посмотреть ${camp ? 'записи' : 'заявку и результаты'} можно в архиве, вернуть — в любой момент.`, 'Убрать в архив', go);
    else confirmAction(`Вернуть ${what} из архива?`, `«${entityName(event)}» снова появится в списке, заявки${camp ? '' : ' и результаты'} откроются.`, 'Вернуть', go, false);
  }
  return { once, nameOf, confirmForParent, withdraw, verify, toggleArchive };
}

/** Header lines, owner and level, tariff size, archived notice with «Вернуть из архива». */
function EventHeader({ event, data, extra, onRestore, busy }: { event: Entity; data: AppData; extra?: string; onRestore: () => void; busy: boolean }) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const collections = data.collections;
  const archived = isEventArchived(event);
  const menu = eventMenu(data.staff, event);
  const camp = asText(event.type) === 'camp';
  const level = eventLevelLabel(event);
  const festival = festivalDisciplinesOf(event);
  return <View>
    {[...eventHeaderLines(event), extra || ''].filter(Boolean).map(line => <Text key={line} style={s.headerLine}>{line}</Text>)}
    {/* Migration 040: level of the tournament and its festival disciplines. */}
    {level || festival.length ? <Text testID="event-level" style={blockStyles.help}>
      {[level ? `Уровень: ${level}` : '', festival.length ? `Фестиваль: ${festival.map(code => DISCIPLINE_LABELS[code]).join(', ')}` : ''].filter(Boolean).join(' · ')}
    </Text> : null}
    {eventOwnerLine(collections, event) ? <Text testID="event-owner" style={blockStyles.help}>{eventOwnerLine(collections, event)}</Text> : null}
    {event.pendingSync === true ? <Text style={blockStyles.help}>Изменения ждут отправки на сервер.</Text> : null}
    {camp ? null : <ApplicationSize eventId={event.id} />}
    {/* 0.8.5: an archived event opens read-only; whoever may archive it brings it back (R8). */}
    {archived ? <View testID="event-archived">
      <Notice tone="info" title={`${camp ? 'Сборы в архиве' : 'Турнир в архиве'}${event.pendingSync === true ? ' · ждёт отправки' : ''}`}
        detail={camp ? 'Новые записи закрыты. Список можно посмотреть.' : 'Новые заявки и результаты закрыты. Заявку и результаты можно посмотреть.'} />
      {menu.restore ? <Button testID="event-restore" title={event.pendingSync === true ? 'Ждёт отправки' : 'Вернуть из архива'} icon="refresh" kind="outline"
        disabled={busy || !buildEventArchive(data.staff, event, false).ok} onPress={onRestore} style={{ marginTop: space.s }} /> : null}
    </View> : null}
  </View>;
}

/** A folded list: «Ждут ответа: 9» opens on tap. */
function Fold({ title, subtitle, count, testID, children, startOpen = false }: { title: string; subtitle?: string; count?: number; testID?: string; children: React.ReactNode; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  return <View style={{ marginTop: space.m }}>
    <Row testID={testID} subtitle={subtitle} title={count === undefined ? title : `${title}: ${count}`} right={open ? 'Скрыть' : 'Показать'} rightIsAction expanded={open} onPress={() => setOpen(value => !value)} />
    {open ? <View>{children}</View> : null}
  </View>;
}

/** One entry with its status and buttons («Родитель подтвердил», «Проверить заявку», «Снять с заявки»). */
function EntryRow({ entry, event, data, actions, extra }: { entry: Entity; event: Entity; data: AppData; actions: ReturnType<typeof useEventActions>; extra?: string }) {
  const s = useStyles();
  const camp = asText(event.type) === 'camp';
  const allowed = entryActions({ staff: data.staff, event, entry, collections: data.collections, pending: actions.once.busy(id(entry)) });
  const sending = entry.pendingSync === true || actions.once.busy(id(entry));
  return <View testID={`entry-${id(entry)}`} style={s.entry}>
    <Text style={s.entryName}>{actions.nameOf(entry)}</Text>
    <Text style={s.entryStatus}>{[entryStatusLabel(entry.status, entry.withdrawnReason), guardianConfirmedByText(entry, data.collections), sending ? 'ждёт отправки' : ''].filter(Boolean).join(' · ')}</Text>
    {extra ? <Text style={s.entryStatus}>{extra}</Text> : null}
    {allowed.verify ? <Button testID={`entry-verify-${id(entry)}`} title="Проверить заявку" icon="check" onPress={() => actions.verify(entry)} /> : null}
    {allowed.confirm ? <Button testID={`entry-confirm-${id(entry)}`} title="Родитель подтвердил" icon="check" kind="outline" onPress={() => actions.confirmForParent(entry)} /> : null}
    {allowed.withdraw ? <Button testID={`entry-withdraw-${id(entry)}`} title={camp ? 'Снять со сборов' : 'Снять с заявки'} kind="quiet" onPress={() => actions.withdraw(entry)} /> : null}
  </View>;
}

/** «Ещё действия»: edit, weight categories, group invitations, Excel files, archive — folded, rarely needed. */
function MoreActions({ event, data, add, actions }: ViewProps & { actions: ReturnType<typeof useEventActions> }) {
  const { accent } = useUiTheme();
  const archived = isEventArchived(event);
  const menu = eventMenu(data.staff, event);
  const camp = asText(event.type) === 'camp';
  const onCommand = (type: string, payload: Record<string, unknown>, entity?: Entity) => add(type, payload, entity);
  return <Fold title="Ещё действия" testID="event-more">
    <EventTools key={`tools:${id(event)}`} event={event} accent={accent} isAdmin={data.staff.role === 'federation_admin'} canEditOrganizerEmail={data.staff.role !== 'coach' && menu.edit}
      canEdit={menu.edit} readOnlyText={archived ? 'В архиве сведения не меняются. Чтобы поправить, сначала верните из архива.' : undefined} onUpdate={payload => add('event.update', payload, event)} />
    {camp ? null : <WeightCategoriesPanel key={`categories:${id(event)}`} event={event} collections={data.collections} role={data.staff.role} accent={accent} onCommand={onCommand} />}
    {archived ? null : <TripInvitePanel key={`invite:${id(event)}`} collections={data.collections} staff={data.staff} event={event} accent={accent} onCommand={onCommand} />}
    {/* 0.8.5: a finished or wrongly created event goes to the archive (also offline); not before it reaches the server. */}
    {menu.archive ? <View style={{ marginTop: space.l }}>
      <Button testID="event-archive" title={event.pendingSync === true ? 'Убрать в архив · ждёт отправки' : camp ? 'Убрать сборы в архив' : 'Убрать турнир в архив'} kind="danger"
        disabled={actions.once.busy('archive') || !buildEventArchive(data.staff, event, true).ok}
        accessibilityHint={camp ? 'Сборы пропадут из списка, новые записи закроются' : 'Турнир пропадёт из списка, новые заявки и результаты закроются'} onPress={() => actions.toggleArchive(true)} />
    </View> : null}
  </Fold>;
}

/** Adding athletes and, after the deadline, «Запросы после срока». */
function Adding({ event, data, add, actions, title }: ViewProps & { actions: ReturnType<typeof useEventActions>; title: string }) {
  const collections = data.collections;
  if (isEventArchived(event)) return null;
  const onCommand = (type: string, payload: Record<string, unknown>, entity?: Entity) => add(type, payload, entity);
  // The panel «Запросы после срока» shows once the deadline has passed, or while requests of the event exist.
  const late = deadlinePassed(event) || lateRequestsFor(collections, event.id).length > 0;
  return <>
    {canEditApplication(data.staff.role, event) ? <AddAthletes key={`add:${id(event)}`} title={title} candidates={entryCandidates(collections, data.staff, event)}
      busy={athlete => actions.once.busy(`add:${id(athlete)}`)}
      onAdd={athlete => actions.once.run(`add:${id(athlete)}`, () => add('event.entry.create', { eventId: event.id, athleteId: athlete.id }))} /> : null}
    {late ? <LateEntryPanel key={`late:${id(event)}`} collections={collections} staff={data.staff} event={event} onCommand={onCommand} /> : null}
  </>;
}

function CompetitionView(props: ViewProps) {
  const { event, data, nav } = props;
  const blockStyles = useBlockStyles();
  const actions = useEventActions(props);
  const collections = data.collections;
  const archived = isEventArchived(event);
  const lists = competitionEntries(collections, event);
  const resultsStarted = resultsOpen(event);
  // 0.9.0: an invitation waits for a parent who never connected the VK bot (only said when the tariff has the bot).
  const botOn = featureOn(data.license, 'parents');
  const applicationRow = <Row testID={`application-open-${id(event)}`} title="Заявка" icon="list"
    subtitle={lists.waiting.length ? `Ждут ответа или проверки: ${lists.waiting.length}` : 'Участники, дисциплины и весовые категории'}
    onPress={() => nav.navigate({ name: 'application', eventId: event.id, part: 'entries' })} />;
  const resultsRow = <Row testID="results-open" title="Результаты" icon="check"
    subtitle={!archived && placesHintVisible(event) && event.startsOn ? `Запись мест с ${date(event.startsOn)}` : 'Места спортсменов по дисциплинам и медали'}
    onPress={() => nav.navigate({ name: 'results', eventId: event.id })} />;
  return <View>
    <ScreenHeader title={entityName(event)} onBack={nav.back} />
    <EventHeader event={event} data={data} onRestore={() => actions.toggleArchive(false)} busy={actions.once.busy('archive')} />
    <Section title="На турнире">
      <TournamentSchedulePanel collections={collections} eventId={event.id} />
    </Section>

    <Section title="Заявка и результаты">
      {resultsStarted || archived ? resultsRow : applicationRow}
      {resultsStarted || archived ? applicationRow : resultsRow}
    </Section>

    <Fold testID="event-preparation" title={archived ? 'Материалы турнира' : 'Подготовка турнира'}
      subtitle={[data.staff.role === 'federation_admin' ? 'Лист жеребьёвки, общая заявка и состав' : 'Лист жеребьёвки и состав участников',
        lists.awaitingPayment.length ? `Оплата не подтверждена: ${lists.awaitingPayment.length}` : ''].filter(Boolean).join(' · ')}>
      <Row testID="draw-sheet-open" title="Лист жеребьёвки" icon="report" onPress={() => nav.navigate({ name: 'application', eventId: event.id, part: 'sheet' })} />
      {data.staff.role === 'federation_admin' ? <Row testID="federation-application-open" title="Общая заявка федерации" icon="send"
        onPress={() => nav.navigate({ name: 'federationApplication', eventId: event.id })} /> : null}
      <Adding {...props} actions={actions} title="Добавить спортсмена в заявку" />

      <Section title="Спортсмены">
        {lists.waiting.length ? <Fold title="Ждут ответа или проверки" count={lists.waiting.length} testID="event-waiting">
          {lists.waiting.map(entry => <EntryRow key={id(entry)} entry={entry} event={event} data={data} actions={actions}
            extra={asText(entry.status) === 'invited' && botOn && !parentsLinked(collections, entry.athleteId) ? 'Родитель не подключён к боту VK' : undefined} />)}
        </Fold> : <Text style={blockStyles.help}>Заявок, ожидающих ответа или проверки, нет.</Text>}
        {lists.awaitingPayment.length > 0 && <Fold title="Оплата не подтверждена" count={lists.awaitingPayment.length} testID="event-awaiting-payment">
          {lists.awaitingPayment.map(entry => <Row key={id(entry)} title={actions.nameOf(entry)} subtitle="Заявка проверена"
            onPress={() => nav.navigate({ name: 'entryEditor', entryId: entry.id })} />)}
        </Fold>}
        <Fold title="В заявке" count={lists.participants.length} testID="event-participants">
          {lists.participants.length ? lists.participants.map(entry => <Row key={id(entry)} title={actions.nameOf(entry)} accessibilityHint="Открыть заявку спортсмена"
            onPress={() => nav.navigate({ name: 'entryEditor', entryId: entry.id })} />)
            : <Empty title="Участников пока нет" detail={lists.awaitingPayment.length ? 'Проверенные заявки ждут подтверждения оплаты.' : 'Здесь появятся спортсмены с подтверждённым участием.'} />}
          {(event.paymentRequired ?? event.payment_required) ? <Text style={blockStyles.help}>Участвуют только проверенные и оплаченные заявки. После обновления данных сервер пересчитает список.</Text> : null}
        </Fold>
        {lists.declined.length ? <Fold title="Отказались" count={lists.declined.length} testID="event-declined">
          {lists.declined.map(entry => <EntryRow key={id(entry)} entry={entry} event={event} data={data} actions={actions} />)}
        </Fold> : null}
      </Section>
      <DeadlineDrops collections={collections} eventId={event.id} />
    </Fold>

    <MoreActions {...props} actions={actions} />
  </View>;
}

function CampView(props: ViewProps) {
  const { event, data, nav } = props;
  const blockStyles = useBlockStyles();
  const actions = useEventActions(props);
  const collections = data.collections;
  // 0.9.0: a withdrawn entry (taken out, or dropped at the deadline) is not «записан»; it can be entered again.
  const entries = activeEntries(collections, event.id);
  const seats = campSeats(collections, event);
  return <View>
    <ScreenHeader title={entityName(event)} onBack={nav.back} />
    <EventHeader event={event} data={data} extra={`Мест: ${seats.taken} из ${seats.capacity}`} onRestore={() => actions.toggleArchive(false)} busy={actions.once.busy('archive')} />

    <Adding {...props} actions={actions} title="Записать спортсмена на сборы" />

    <Section title="Спортсмены">
      {entries.length ? <Fold title="Записаны на сборы" count={entries.length} testID="camp-entries">
        {entries.map(entry => <EntryRow key={id(entry)} entry={entry} event={event} data={data} actions={actions}
          extra={asText(entry.status) === 'confirmed' ? 'Есть место' : undefined} />)}
      </Fold> : <Text style={blockStyles.help}>Пока никто не записан.</Text>}
      <Text style={blockStyles.help}>Заявка, созданная без интернета, не бронирует место. Сервер подтвердит место после ответа родителя.</Text>
    </Section>
    <DeadlineDrops collections={collections} eventId={event.id} />

    <MoreActions {...props} actions={actions} />
  </View>;
}

/** Collapsed list with a search box: avoids a wall of 50 rows that each create an entry on tap. */
function AddAthletes({ title, candidates, onAdd, busy }: { title: string; candidates: Entity[]; onAdd: (athlete: Entity) => void; busy: (athlete: Entity) => boolean }) {
  const { colors } = useUiTheme();
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLocaleLowerCase('ru');
  const visible = candidates.filter(a => !q || entityName(a).toLocaleLowerCase('ru').includes(q)).slice(0, 50);
  return <View style={{ marginTop: space.l }}>
    <Button testID="event-add-athlete" title={open ? 'Скрыть список' : title} kind="outline" icon={open ? undefined : 'plus'} onPress={() => setOpen(v => !v)} />
    {open ? <>
      <TextInput accessibilityLabel="Поиск спортсмена" placeholder="Начните вводить фамилию" placeholderTextColor={colors.faint} value={query} onChangeText={setQuery} style={s.search} />
      <Text style={blockStyles.help}>Нажмите на имя, чтобы создать заявку. Родитель получит вопрос об участии.</Text>
      {visible.length ? visible.map(a => <Row key={id(a)} title={entityName(a)} right={busy(a) ? 'Добавляем…' : 'Добавить'} rightIsAction onPress={() => onAdd(a)} />)
        : <Text style={blockStyles.help}>Никого не нашли. Измените поиск.</Text>}
    </> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  headerLine: { color: colors.ink, fontSize: type.body, fontWeight: '700', marginTop: 2 },
  entry: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginVertical: 4 },
  entryName: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  entryStatus: { color: colors.muted, fontSize: type.small, marginTop: 2, marginBottom: 4 },
  search: { borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, fontSize: type.body, color: colors.ink, backgroundColor: colors.card, marginTop: space.s },
}));
