import React, { useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { AthleteName, FormerAthletes, WaitingAthletes, useListStyles, withAll } from '../TrainingManagement';
import { trainingAthletes, trainingPlaces } from '../training';
import { Collections, Entity, Staff, asText, entityName, sameId } from '../types';
import { Button, Card, Chips, Empty, Notice, ScreenHeader, Section, UiThemeProvider, confirmAction, useUiTheme } from '../ui';
import { athleteStatus } from './athleteStats';
import { useFreshFocus, useRemembered } from './filterMemory';
import { PendingAthlete, athleteHall, liveGroups, offeredOrAll } from './placement';

type Add = (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void>;

/** Where «Открыть распределение по группам» of an athlete card starts: the athlete's name and hall (0.8.1). */
export type DistributionFocus = { search?: string; clubId?: string; pointId?: string };
export function distributionFocusFor(collections: Collections, athlete: Entity): DistributionFocus {
  const hall = athleteHall(collections, athlete);
  return { search: entityName(athlete), clubId: hall?.clubId == null ? undefined : asText(hall.clubId), pointId: hall ? asText(hall.id) : undefined };
}

type Props = {
  collections: Collections; staff: Staff; accent: string; onCommand: Add; onAthletePress?: (athlete: Entity) => void; onBack: () => void;
  /** 0.8.1: athletes added on this phone and not sent yet (pendingNewAthletes of the outbox). */
  pending?: PendingAthlete[];
  /** The focus of the athlete card (the route object): wins on its first mount only, later the remembered filters. */
  initial?: DistributionFocus;
};

/**
 * 0.9.1 «Распределить по группам» (federation administrator, club leader): the 0.8 «Кто в какой группе» list moved
 * off the «Спортсмены» tab unchanged. Picking a group does not narrow the list: everyone of the place is listed with
 * «В группу» / «Убрать из группы»; «Только эта группа» shows the members; athletes without a hall are candidates
 * under every hall.
 */
export function DistributionScreen({ collections, staff, accent, onCommand, onAthletePress, onBack, pending = [], initial }: Props) {
  const { colors } = useUiTheme();
  const s = useListStyles();
  const fresh = useFreshFocus('distribution:initial', initial);
  const [clubChoice, setClub] = useRemembered('distribution:club', '', fresh ? initial?.clubId || '' : undefined);
  const [pointChoice, setPoint] = useRemembered('distribution:point', '', fresh ? initial?.pointId || '' : undefined);
  const [groupChoice, setGroup] = useRemembered('distribution:group', '', fresh ? '' : undefined);
  const [search, setSearch] = useRemembered('distribution:search', '', fresh ? initial?.search || '' : undefined);
  const [unassigned, setUnassigned] = useRemembered('distribution:unassigned', false, fresh ? false : undefined);
  const [rosterOnly, setRosterOnly] = useRemembered('distribution:rosterOnly', false, fresh ? false : undefined);
  const [showInactive, setShowInactive] = useRemembered('distribution:showInactive', false, fresh ? false : undefined);
  const [error, setError] = useState(''); const [busy, setBusy] = useState<string[]>([]); const locks = useRef(new Set<string>());
  const canEdit = staff.role !== 'coach';
  // 0.8.1: a choice that is no longer offered (archived after a sync) counts as «Все» instead of emptying the list.
  const clubId = offeredOrAll(trainingPlaces(collections, '', '').clubs, clubChoice);
  const pointId = offeredOrAll(trainingPlaces(collections, clubId, '').points, pointChoice);
  const { clubs, points, groups } = trainingPlaces(collections, clubId, pointId);
  const groupId = offeredOrAll(groups, groupChoice);
  const selectedGroup = groups.find(g => sameId(g.id, groupId));
  const memberships = collections.memberships || [];
  const rosterGroup = rosterOnly && selectedGroup ? asText(selectedGroup.id) : '';
  const place = { clubId, pointId, candidates: true };
  const visible = trainingAthletes(collections, search, rosterGroup, canEdit && unassigned, showInactive, staff.role, place);
  // Counted within the other filters: «(N)» is exactly what the button adds to this list.
  const inactiveCount = trainingAthletes(collections, search, rosterGroup, canEdit && unassigned, true, staff.role, place).filter(athlete => athleteStatus(athlete) === 'inactive').length;
  const waiting = canEdit && !rosterGroup ? pending.filter(item => (!pointId || !item.pointId || sameId(item.pointId, pointId)) && (!unassigned || !item.groupId)) : [];
  async function toggle(athlete: Entity) {
    if (!canEdit || !selectedGroup) return;
    const key = `${selectedGroup.id}:${athlete.id}`;
    const existing = memberships.find(m => sameId(m.groupId, selectedGroup.id) && sameId(m.athleteId, athlete.id));
    if (locks.current.has(key) || existing?.pendingSync) return;
    locks.current.add(key); setBusy([...locks.current]); setError('');
    try { await onCommand('groupMembership.upsert', { groupId: selectedGroup.id, athleteId: athlete.id, active: existing?.active === false || !existing }, existing || { id: key, version: 0 }); }
    catch (e) { setError((e as Error).message); }
    finally { locks.current.delete(key); setBusy([...locks.current]); }
  }
  const listTitle = unassigned ? 'Спортсмены без группы' : rosterOnly && selectedGroup ? `Состав группы «${entityName(selectedGroup)}»` : staff.role === 'federation_admin' ? 'Все спортсмены федерации' : 'Ваши спортсмены';
  const hasAthletes = (collections.athletes || []).length > 0;
  return <UiThemeProvider accent={accent}><View>
    <ScreenHeader title="Распределить по группам" purpose="Добавляйте спортсменов в группы и убирайте из групп. Нажмите на имя, чтобы открыть карточку спортсмена." onBack={onBack} />
    <Section title="Кто в какой группе" hint="Выберите зал и группу, затем нажмите «В группу» рядом со спортсменом. Один спортсмен может ходить в несколько групп.">
      <Chips label="1. Клуб" items={withAll(clubs)} value={clubId} onChange={value => { setClub(value); setPoint(''); setGroup(''); setRosterOnly(false); }} />
      <Chips label="2. Зал, где идут занятия" items={withAll(points)} value={pointId} onChange={value => { setPoint(value); setGroup(''); setRosterOnly(false); }} />
      <Chips label="3. Группа" items={withAll(groups)} value={groupId} onChange={value => { setGroup(value); setUnassigned(false); if (!value) setRosterOnly(false); }} />
      <Text style={s.help}>{canEdit
        ? selectedGroup ? `Выбрана группа «${entityName(selectedGroup)}». Другие группы спортсмена не меняются.` : 'Чтобы добавить спортсмена в группу, сначала выберите группу выше.'
        : 'Состав групп меняет руководитель клуба или администратор. Вам доступен просмотр списков.'}</Text>
      <Text style={s.label}>Найти спортсмена</Text>
      <TextInput testID="distribution-search" accessibilityLabel="Поиск спортсмена для распределения" placeholder="Фамилия или имя" placeholderTextColor={colors.faint} value={search} onChangeText={setSearch} style={s.input} />
      <View style={s.options}>
        {selectedGroup ? <Button testID="distribution-filter-roster" title={`${rosterOnly ? '✓ ' : ''}Только эта группа`} kind={rosterOnly ? 'solid' : 'outline'} accent={accent} onPress={() => { setRosterOnly(!rosterOnly); setUnassigned(false); }} /> : null}
        {canEdit ? <Button testID="distribution-filter-unassigned" title={`${unassigned ? '✓ ' : ''}Без группы`} kind={unassigned ? 'solid' : 'outline'} accent={accent} onPress={() => { setUnassigned(!unassigned); setRosterOnly(false); }} /> : null}
        {inactiveCount || showInactive ? <Button testID="distribution-filter-inactive" title={showInactive ? '✓ Показаны те, кто не занимается' : `Показать тех, кто не занимается (${inactiveCount})`} kind={showInactive ? 'solid' : 'outline'} accent={accent} onPress={() => setShowInactive(!showInactive)} /> : null}
      </View>
    </Section>
    <Text accessibilityRole="header" style={s.listTitle}>{listTitle}: {visible.length}</Text>
    {error ? <Notice tone="error" title="Не получилось сохранить" detail={error} /> : null}
    <WaitingAthletes waiting={waiting} />
    {visible.map(athlete => {
      const member = memberships.find(m => sameId(m.groupId, selectedGroup?.id) && sameId(m.athleteId, athlete.id));
      const active = !!member && member.active !== false; const pending = !!member?.pendingSync || busy.includes(`${selectedGroup?.id}:${athlete.id}`);
      const names = liveGroups(collections, athlete.id).map(entityName);
      const groupsText = [names.join(', ') || 'Группа не назначена', athleteStatus(athlete) === 'inactive' ? 'не занимается' : ''].filter(Boolean).join(' · ');
      return <Card key={asText(athlete.id)} style={s.row}>
        <AthleteName athlete={athlete} line={groupsText} onPress={onAthletePress} />
        {canEdit && selectedGroup ? <Button
          title={pending ? 'Ждёт отправки' : active ? 'Убрать из группы' : 'В группу'}
          kind={active && !pending ? 'danger' : 'solid'} accent={accent} disabled={pending} style={s.action}
          onPress={() => active
            ? confirmAction('Убрать из группы?', `${entityName(athlete)} перестанет входить в состав группы «${entityName(selectedGroup)}». Другие группы не изменятся.`, 'Убрать', () => void toggle(athlete))
            : void toggle(athlete)} /> : null}
      </Card>;
    })}
    {!visible.length ? <Empty title={hasAthletes ? 'Никого не найдено' : 'Спортсменов пока нет'} detail={hasAthletes ? `Измените поиск, выберите «Все» в клубе и зале или выключите фильтры «Только эта группа» и «Без группы».${inactiveCount && !showInactive ? ' Тех, кто не занимается, показывает отдельная кнопка.' : ''}` : 'Они появятся здесь после добавления спортсменов и обновления данных.'} /> : null}
    <FormerAthletes collections={collections} staff={staff} search={search} onAthletePress={onAthletePress} />
  </View></UiThemeProvider>;
}
