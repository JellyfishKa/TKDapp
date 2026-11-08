import React from 'react';
import { View } from 'react-native';
import { duplicateCounts } from '../athletes/duplicates';
import { duplicatesRow } from '../athletes/mergeView';
import { athleteHall, pendingNewAthletes } from '../athletes/placement';
import type { AppData } from '../sync';
import { TrainingManagement } from '../TrainingManagement';
import { plural } from '../orgRules';
import { Collections, Entity, asText, entityName } from '../types';
import { Button, Row, ScreenHeader, useUiTheme } from '../ui';
import { unassignedCount } from './model';
import type { AddCommand } from './shared';

/** 0.8.1: where «Открыть распределение по группам» of an athlete card starts: the athlete's name and hall. */
export type AthletesFocus = { key: string; search: string; clubId?: string; pointId?: string };
export function athletesFocusFor(collections: Collections, athlete: Entity): AthletesFocus {
  const hall = athleteHall(collections, athlete);
  return { key: `${asText(athlete.id)}:${Date.now()}`, search: entityName(athlete), clubId: hall?.clubId == null ? undefined : asText(hall.clubId), pointId: hall ? asText(hall.id) : undefined };
}

type Props = { data: AppData; add: AddCommand; onAthletePress: (athlete: Entity) => void; onAddAthlete: () => void; onOpenUnassigned: () => void;
  /** 0.9.0 «Возможные дубли». */
  onOpenDuplicates: () => void; focus?: AthletesFocus | null };

/** «Спортсмены»: list, search and group distribution (TrainingManagement), plus adding athletes for editors. */
export function AthletesScreen({ data, add, onAthletePress, onAddAthlete, onOpenUnassigned, onOpenDuplicates, focus }: Props) {
  const { accent } = useUiTheme();
  const editor = data.staff.role !== 'coach';
  const unassigned = editor ? unassignedCount(data.collections, data.staff.role) : 0;
  const pending = editor ? pendingNewAthletes(data.outbox || [], data.applied) : [];
  const waiting = pending.filter(item => !item.groupId).length;
  const duplicates = duplicatesRow(duplicateCounts(data.collections));
  return <View>
    <ScreenHeader title="Спортсмены" purpose={editor ? 'Кто занимается и в каких группах. Нажмите на имя, чтобы открыть карточку спортсмена.' : 'Спортсмены ваших групп. Нажмите на имя, чтобы открыть карточку спортсмена.'} />
    {editor ? <View style={{ marginTop: 8 }}>
      <Button title="Добавить спортсмена" icon="plus" large onPress={onAddAthlete} />
      <Row icon="athletes" title={`Без группы: ${unassigned}`} subtitle={waiting ? `Назначить спортсменам зал и группу · ещё ${waiting} ${plural(waiting, ['ждёт', 'ждут', 'ждут'])} отправки` : 'Назначить спортсменам зал и группу'} onPress={onOpenUnassigned} />
    </View> : null}
    {duplicates ? <Row icon="warning" testID="athletes-duplicates" title={duplicates.title} subtitle={duplicates.subtitle} onPress={onOpenDuplicates} /> : null}
    <TrainingManagement key={focus?.key || 'all'} initial={focus || undefined} pending={pending} collections={data.collections} staff={data.staff} accent={accent} onCommand={add} onAthletePress={onAthletePress} />
  </View>;
}
