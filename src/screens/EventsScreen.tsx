import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { EventTools } from '../EventTools';
import { canManageEvent, entryCandidates, eventOwnerLine, isFederationEvent, FEDERATION_EVENT_LABEL } from '../events/federationEvents';
import { buildEventArchive, isEventArchived, visibleEvents } from '../events/eventArchive';
import { resultsOpen } from '../events/resultRules';
import { eventLevelLabel, festivalDisciplinesOf } from '../events/eventLevel';
import { DISCIPLINE_LABELS, canEditApplication, deadlinePassed } from '../events/entryRules';
import { LateEntryPanel } from '../events/LateEntryPanel';
import { lateRequestsFor } from '../events/lateEntries';
import { WeightCategoriesPanel } from '../events/WeightCategoriesPanel';
import { DeadlineDrops, TripInvitePanel } from '../events/TripPanels';
import { activeEntries, parentsLinked } from '../events/tripInvite';
import { featureOn } from '../license';
import { useNavigation } from '../navigation';
import { ApplicationSize } from './LicenseScreen';
import type { AppData } from '../sync';
import { asText, Entity, entityName, sameId } from '../types';
import { useBlockStyles, Button, Card, confirmAction, date, Empty, id, makeStyles, Notice, radius, Row, ScreenHeader, Section, space, touch, type, useUiTheme } from '../ui';
import { entryStatusLabel } from './model';
import type { AddCommand, OpenForm } from './shared';

type Props = {
  data: AppData;
  add: AddCommand;
  openForm: OpenForm;
  selectedCompetition: string;
  onSelectCompetition: (id: string) => void;
  selectedCamp: string;
  onSelectCamp: (id: string) => void;
};

/** add() already tells the person when saving failed. */
const noop = () => {};

/** «Турниры»: competitions (entries, performances, results, files) and summer camps. */
export function EventsScreen({ data, add, openForm, selectedCompetition, onSelectCompetition, selectedCamp, onSelectCamp }: Props) {
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const { accent } = useUiTheme();
  const nav = useNavigation();
  const collections = data.collections;
  const athletes = collections.athletes || [];
  const applications = collections.eventEntries || [];
  const charges = collections.charges || [];
  // 0.8.5: archived tournaments are hidden behind «Показать архив».
  const [showArchive, setShowArchive] = useState(false);
  const allCompetitions = (collections.events || []).filter(e => e.type === 'competition');
  const archivedCount = allCompetitions.filter(isEventArchived).length;
  const competitions = visibleEvents(allCompetitions, showArchive && archivedCount > 0);
  const camps = (collections.events || []).filter(e => e.type === 'camp');
  const selectedEventEntity = competitions.find(c => id(c) === selectedCompetition) || competitions[0];
  const archived = isEventArchived(selectedEventEntity);
  const canManage = !!selectedEventEntity && canManageEvent(data.staff.role, selectedEventEntity);
  const archiveDraft = selectedEventEntity ? buildEventArchive(data.staff.role, selectedEventEntity, !archived) : null;
  function toggleArchive(event: Entity, archive: boolean) {
    const draft = buildEventArchive(data.staff.role, event, archive);
    if (!draft.ok) return;
    const send = () => { add(draft.type, draft.payload, draft.entity).catch(noop); };
    if (archive) confirmAction('Убрать турнир в архив?', `«${entityName(event)}» пропадёт из списка турниров. Новые заявки и результаты будут закрыты. Заявку и результаты можно будет посмотреть в архиве, вернуть турнир можно в любой момент.`, 'Убрать в архив', send);
    else confirmAction('Вернуть турнир из архива?', `«${entityName(event)}» снова появится в списке, заявки и результаты откроются.`, 'Вернуть', send, false);
  }
  const selectedCampEntity = camps.find(c => id(c) === selectedCamp) || camps[0];
  // 0.9.0: a withdrawn entry (taken out, or dropped at the deadline) is not «записан»; it can be entered again.
  const campEntries = selectedCampEntity ? activeEntries(collections, selectedCampEntity.id) : [];
  // 0.8.4: an entry taken out of the application («Снят с заявки») is not shown anywhere on the tournament.
  const eventApplications = applications.filter(a => selectedEventEntity && sameId(a.eventId, selectedEventEntity.id) && a.status !== 'withdrawn');
  const activeApplications = eventApplications.filter(a => {
    if (a.status !== 'verified') return false;
    if (!selectedEventEntity?.paymentRequired) return true;
    const entryCharges = charges.filter(c => sameId(c.eventEntryId, a.id) && c.status === 'open');
    return entryCharges.length > 0 && entryCharges.every(c => Number(c.paidKopecks || 0) >= Number(c.amountKopecks || 0));
  });
  const waiting = eventApplications.filter(a => a.status !== 'verified');
  const resultsStarted = resultsOpen(selectedEventEntity) && !archived;
  const athleteName = (athleteId: unknown) => { const athlete = athletes.find(s => sameId(s.id, athleteId)); return athlete ? entityName(athlete) : `Спортсмен № ${asText(athleteId)}`; };
  // 0.9.0: an invitation waits for a parent who never connected the VK bot (only said when the tariff has the bot).
  const botOn = featureOn(data.license, 'parents');
  const onCommand = (type: string, payload: Record<string, unknown>, entity?: Entity) => add(type, payload, entity);
  // The panel «Запросы после срока» shows once the deadline has passed, or while requests of the event exist.
  const showLate = (event: Entity) => deadlinePassed(event) || lateRequestsFor(collections, event.id).length > 0;

  return <View>
    <ScreenHeader title="Турниры и сборы" purpose="Заявки спортсменов, выступления и результаты." />
    <Button title="Новый турнир" icon="plus" large onPress={() => openForm('competition')} style={{ marginTop: 8 }} />

    <Section title="Турниры" count={competitions.length || undefined} hint={competitions.length > 1 ? 'Нажмите на турнир, чтобы открыть его заявки.' : undefined}
      action={archivedCount ? showArchive ? 'Скрыть архив' : `Показать архив (${archivedCount})` : undefined} onAction={archivedCount ? () => setShowArchive(value => !value) : undefined}>
      {competitions.length ? competitions.map(c => <Row key={id(c)} title={entityName(c)} subtitle={[isEventArchived(c) ? 'в архиве' : '', isFederationEvent(c) ? FEDERATION_EVENT_LABEL : '', eventLevelLabel(c), date(c.startsOn), asText(c.location)].filter(Boolean).join(', ')} selected={sameId(selectedEventEntity?.id, c.id)} onPress={() => onSelectCompetition(id(c))} />)
        : archivedCount ? <Empty title="Действующих турниров нет" detail={`В архиве: ${archivedCount}. Нажмите «Показать архив», чтобы посмотреть их.`} />
        : <Empty title="Турниров пока нет" detail="Создайте турнир кнопкой «Новый турнир». Без интернета он сохранится на этом устройстве и отправится позже." />}
    </Section>

    {selectedEventEntity ? <Card style={s.eventCard}>
      <Text accessibilityRole="header" style={s.eventTitle}>{entityName(selectedEventEntity)}</Text>
      {/* Migration 040: level of the tournament and its festival disciplines. */}
      {eventLevelLabel(selectedEventEntity) || festivalDisciplinesOf(selectedEventEntity).length ? <Text testID="event-level" style={blockStyles.help}>
        {[eventLevelLabel(selectedEventEntity) ? `Уровень: ${eventLevelLabel(selectedEventEntity)}` : '',
          festivalDisciplinesOf(selectedEventEntity).length ? `Фестиваль: ${festivalDisciplinesOf(selectedEventEntity).map(code => DISCIPLINE_LABELS[code]).join(', ')}` : ''].filter(Boolean).join(' · ')}
      </Text> : null}
      {eventOwnerLine(collections, selectedEventEntity) ?<Text testID="event-owner" style={blockStyles.help}>{eventOwnerLine(collections, selectedEventEntity)}</Text> : null}
      <ApplicationSize eventId={selectedEventEntity.id} />
      {/* 0.8.5: an archived tournament opens read-only; whoever can edit it may bring it back. */}
      {archived ? <View testID="event-archived">
        <Notice tone="info" title={selectedEventEntity.pendingSync === true ? 'Турнир в архиве · ждёт отправки' : 'Турнир в архиве'} detail="Новые заявки и результаты закрыты. Заявку и результаты можно посмотреть." />
        {canManage ? <Button testID="event-restore" title={selectedEventEntity.pendingSync === true ? 'Ждёт отправки' : 'Вернуть из архива'} icon="refresh" kind="outline" disabled={!archiveDraft?.ok}
          onPress={() => toggleArchive(selectedEventEntity, false)} style={{ marginTop: space.s }} /> : null}
      </View> : null}
      {/* 0.8.4: «Результаты» is always there (read-only before the start); from the first day it is the main button, on top. */}
      {resultsStarted ? <Button testID="results-open" title="Результаты: отметить места" icon="check" large accessibilityHint="Места спортсменов по дисциплинам, медали и файл с результатами"
        onPress={() => nav.navigate({ name: 'results', eventId: selectedEventEntity.id })} style={{ marginTop: space.s }} /> : null}
      <Text style={blockStyles.help}>Путь заявки: родитель подтверждает участие, затем тренер проверяет заявку.</Text>
      <Button testID={`application-open-${id(selectedEventEntity)}`} title="Заявка и лист жеребьёвки" icon="report" kind={resultsStarted ? 'outline' : 'solid'} accessibilityHint="Дисциплины, весовые категории, проверка и файл для судей"
        onPress={() => nav.navigate({ name: 'application', eventId: selectedEventEntity.id })} style={{ marginTop: space.s }} />
      {data.staff.role === 'federation_admin' ? <Button testID="federation-application-open" title="Общая заявка федерации" icon="send" kind="outline" accessibilityHint="Все клубы, общий лист жеребьёвки и отправка организатору"
        onPress={() => nav.navigate({ name: 'federationApplication', eventId: selectedEventEntity.id })} style={{ marginTop: space.s }} /> : null}
      {!resultsStarted ? <Button testID="results-open" title="Результаты" icon="check" kind="outline"
        accessibilityHint={selectedEventEntity.startsOn ? `Отмечать места можно с ${date(selectedEventEntity.startsOn)}. Сейчас — список спортсменов и категории.` : 'Места спортсменов по дисциплинам'}
        onPress={() => nav.navigate({ name: 'results', eventId: selectedEventEntity.id })} style={{ marginTop: space.s }} /> : null}
      {!resultsStarted && !archived && selectedEventEntity.startsOn ? <Text style={blockStyles.help}>{`Места отмечаются в «Результатах» с ${date(selectedEventEntity.startsOn)}.`}</Text> : null}

      <Section title="Ждут ответа или проверки" count={waiting.length}>
        {waiting.length ? waiting.map(a => <View key={id(a)} style={s.entry}>
          <Text style={s.entryName}>{athleteName(a.athleteId)}</Text>
          <Text style={s.entryStatus}>{entryStatusLabel(a.status, a.withdrawnReason)}</Text>
          {a.status === 'invited' && botOn && !parentsLinked(collections, a.athleteId) ? <Text style={s.entryStatus}>Родитель не подключён к боту VK</Text> : null}
          {a.status === 'guardian_confirmed' && !archived ? <Button title="Проверить заявку" icon="check" onPress={() => add('event.entry.verify', { entryId: a.id }).catch(noop)} /> : null}
        </View>) : <Text style={blockStyles.help}>Все заявки проверены.</Text>}
      </Section>

      <Section title="Участники" count={activeApplications.length} hint={activeApplications.length ? 'Места на турнире записываются в «Результатах» после его начала.' : undefined}>
        {activeApplications.length ? activeApplications.map(a => <Row key={id(a)} title={athleteName(a.athleteId)} />)
          : <Empty title="Проверенных заявок нет" detail="Когда родитель подтвердит участие, нажмите «Проверить заявку» выше." />}
        {selectedEventEntity.paymentRequired ? <Text style={blockStyles.help}>Участвуют только проверенные и оплаченные заявки. После обновления данных сервер пересчитает список.</Text> : null}
      </Section>
      <DeadlineDrops collections={collections} eventId={selectedEventEntity.id} />

      <EventTools event={selectedEventEntity} accent={accent} isAdmin={data.staff.role === 'federation_admin'} canEditOrganizerEmail={data.staff.role !== 'coach' && canManage && !archived} canEdit={canManage && !archived} onUpdate={payload => add('event.update', payload, selectedEventEntity)} />
      <WeightCategoriesPanel event={selectedEventEntity} collections={collections} role={data.staff.role} accent={accent} onCommand={(type, payload, entity) => add(type, payload, entity)} />

      {/* 0.9.0: after the deadline coaches and leaders ask «добавить после срока» instead; the administrator decides there. */}
      {archived || !showLate(selectedEventEntity) ? null : <LateEntryPanel collections={collections} staff={data.staff} event={selectedEventEntity} onCommand={onCommand} />}
      {archived || !canEditApplication(data.staff.role, selectedEventEntity) ? null : <AddAthletes title="Добавить спортсмена в заявку" candidates={entryCandidates(collections, data.staff, selectedEventEntity)} onAdd={a => add('event.entry.create', { eventId: selectedEventEntity.id, athleteId: a.id }).catch(noop)} />}
      {archived ? null : <TripInvitePanel collections={collections} staff={data.staff} event={selectedEventEntity} accent={accent} onCommand={onCommand} />}

      {/* 0.8.5: a finished or wrongly created tournament goes to the archive (also offline); not before it reaches the server. */}
      {canManage && !archived && !asText(selectedEventEntity.id).startsWith('local:') ? <View style={{ marginTop: space.l }}>
        <Button testID="event-archive" title={selectedEventEntity.pendingSync === true ? 'Убрать в архив · ждёт отправки' : 'Убрать турнир в архив'} kind="danger" disabled={!archiveDraft?.ok}
          accessibilityHint="Турнир пропадёт из списка, новые заявки и результаты закроются" onPress={() => toggleArchive(selectedEventEntity, true)} />
      </View> : null}
    </Card> : null}

    <Section title="Летние сборы" count={camps.length || undefined} action="Новые сборы" onAction={() => openForm('camp')}>
      {camps.length ? camps.map(c => <Row key={id(c)} title={entityName(c)} subtitle={`${date(c.startsOn)} – ${date(c.endsOn)}, мест: ${asText(c.capacity)}`} right={`${applications.filter(a => sameId(a.eventId, c.id) && a.status === 'confirmed').length} из ${asText(c.capacity)}`} selected={sameId(c.id, selectedCampEntity?.id)} onPress={() => onSelectCamp(id(c))} />)
        : <Empty title="Сборов пока нет" detail="Создайте сборы и укажите количество мест. Место подтверждается после ответа родителя." action="Новые сборы" onAction={() => openForm('camp')} />}
    </Section>

    {selectedCampEntity ? <Card style={s.eventCard}>
      <Text accessibilityRole="header" style={s.eventTitle}>{entityName(selectedCampEntity)}</Text>
      <Section title="Записаны на сборы" count={campEntries.length}>
        {campEntries.length ? campEntries.map(e => <Row key={id(e)} title={athleteName(e.athleteId)} subtitle={entryStatusLabel(e.status, e.withdrawnReason)} right={e.status === 'confirmed' ? 'Есть место' : undefined} />) : <Text style={blockStyles.help}>Пока никто не записан.</Text>}
      </Section>
      <DeadlineDrops collections={collections} eventId={selectedCampEntity.id} />
      <Text style={blockStyles.help}>Заявка, созданная без интернета, не бронирует место. Сервер подтвердит место после ответа родителя.</Text>
      {isEventArchived(selectedCampEntity) || !showLate(selectedCampEntity) ? null : <LateEntryPanel collections={collections} staff={data.staff} event={selectedCampEntity} onCommand={onCommand} />}
      {!canEditApplication(data.staff.role, selectedCampEntity) ? null : <AddAthletes title="Записать спортсмена на сборы" candidates={entryCandidates(collections, data.staff, selectedCampEntity)} onAdd={a => add('event.entry.create', { eventId: selectedCampEntity.id, athleteId: a.id }).catch(noop)} />}
      {isEventArchived(selectedCampEntity) ? null : <TripInvitePanel collections={collections} staff={data.staff} event={selectedCampEntity} accent={accent} onCommand={onCommand} />}
    </Card> : null}
  </View>;
}

/** Collapsed list with a search box: avoids a wall of 50 rows that each create an entry on tap. */
function AddAthletes({ title, candidates, onAdd }: { title: string; candidates: Entity[]; onAdd: (athlete: Entity) => void }) {
  const { colors } = useUiTheme();
  const blockStyles = useBlockStyles();
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLocaleLowerCase('ru');
  const visible = candidates.filter(a => !q || entityName(a).toLocaleLowerCase('ru').includes(q)).slice(0, 50);
  return <View style={{ marginTop: space.l }}>
    <Button title={open ? 'Скрыть список' : title} kind="outline" icon={open ? undefined : 'plus'} onPress={() => setOpen(v => !v)} />
    {open ? <>
      <TextInput accessibilityLabel="Поиск спортсмена" placeholder="Начните вводить фамилию" placeholderTextColor={colors.faint} value={query} onChangeText={setQuery} style={s.search} />
      <Text style={blockStyles.help}>Нажмите на имя, чтобы создать заявку. Родитель получит вопрос об участии.</Text>
      {visible.length ? visible.map(a => <Row key={id(a)} title={entityName(a)} right="Добавить" rightIsAction onPress={() => onAdd(a)} />) : <Text style={blockStyles.help}>Никого не нашли. Измените поиск.</Text>}
    </> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  eventCard: { marginTop: space.l, padding: space.l },
  eventTitle: { color: colors.ink, fontSize: type.title, fontWeight: '800' },
  entry: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: space.m, marginVertical: 4 },
  entryName: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  entryStatus: { color: colors.muted, fontSize: type.small, marginTop: 2, marginBottom: 4 },
  search: { borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, fontSize: type.body, color: colors.ink, backgroundColor: colors.card, marginTop: space.s },
}));
