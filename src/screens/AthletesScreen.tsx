import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { duplicateCounts } from '../athletes/duplicates';
import { duplicatesRow } from '../athletes/mergeView';
import { pendingNewAthletes } from '../athletes/placement';
import type { AppData } from '../sync';
import { AthleteList } from '../TrainingManagement';
import { plural } from '../orgRules';
import { Entity } from '../types';
import { Button, Row, ScreenHeader, space, useUiTheme } from '../ui';
import { unassignedCount } from './model';

type Props = { data: AppData; onAthletePress: (athlete: Entity) => void; onAddAthlete: () => void; onOpenUnassigned: () => void;
  /** 0.9.0 «Возможные дубли». */
  onOpenDuplicates: () => void;
  /** 0.9.1 «Распределить по группам» (federation administrator, club leader). */
  onOpenDistribution: () => void };

/** «Спортсмены»: the list with search and filters (AthleteList); editors also add athletes and distribute them into groups. */
export function AthletesScreen({ data, onAthletePress, onAddAthlete, onOpenUnassigned, onOpenDuplicates, onOpenDistribution }: Props) {
  const { accent } = useUiTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 960;
  const editor = data.staff.role !== 'coach';
  const unassigned = editor ? unassignedCount(data.collections, data.staff.role) : 0;
  const pending = editor ? pendingNewAthletes(data.outbox || [], data.applied) : [];
  const waiting = pending.filter(item => !item.groupId).length;
  const duplicates = duplicatesRow(duplicateCounts(data.collections));
  return <View>
    <ScreenHeader title="Спортсмены" purpose={editor ? 'Кто занимается и в каких группах. Нажмите на имя, чтобы открыть карточку спортсмена.' : 'Спортсмены ваших групп. Нажмите на имя, чтобы открыть карточку спортсмена.'} />
    {editor ? <View style={{ marginTop: 8 }}>
      <View style={wide ? { flexDirection: 'row', gap: space.s } : undefined}>
        <Button title="Добавить спортсмена" icon="plus" large={!wide} onPress={onAddAthlete} style={wide ? { flex: 1 } : undefined} />
        <Button testID="athletes-distribute" title="Распределить по группам" kind="outline" onPress={onOpenDistribution} style={wide ? { flex: 1 } : undefined} />
      </View>
      {/* 0.9.1 (R10): not «Без группы», that is the filter button of the list below. */}
      <Row icon="athletes" testID="athletes-unassigned" title={`Назначить зал и группу: ${unassigned}`} subtitle={waiting ? `Спортсмены, у которых ещё нет группы · ещё ${waiting} ${plural(waiting, ['ждёт', 'ждут', 'ждут'])} отправки` : 'Спортсмены, у которых ещё нет группы'} onPress={onOpenUnassigned} />
    </View> : null}
    {duplicates ? <Row icon="warning" testID="athletes-duplicates" title={duplicates.title} subtitle={duplicates.subtitle} onPress={onOpenDuplicates} /> : null}
    <AthleteList pending={pending} collections={data.collections} staff={data.staff} accent={accent} onAthletePress={onAthletePress} />
  </View>;
}
