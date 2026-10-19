import React from 'react';
import { View } from 'react-native';
import type { AppData } from '../sync';
import { TrainingManagement } from '../TrainingManagement';
import { Entity } from '../types';
import { Button, Row, ScreenHeader, useUiTheme } from '../ui';
import { unassignedCount } from './model';
import type { AddCommand } from './shared';

type Props = { data: AppData; add: AddCommand; onAthletePress: (athlete: Entity) => void; onAddAthlete: () => void; onOpenUnassigned: () => void };

/** «Спортсмены»: list, search and group distribution (TrainingManagement), plus adding athletes for editors. */
export function AthletesScreen({ data, add, onAthletePress, onAddAthlete, onOpenUnassigned }: Props) {
  const { accent } = useUiTheme();
  const editor = data.staff.role !== 'coach';
  const unassigned = editor ? unassignedCount(data.collections) : 0;
  return <View>
    <ScreenHeader title="Спортсмены" purpose={editor ? 'Кто занимается и в каких группах. Нажмите на имя, чтобы открыть карточку спортсмена.' : 'Спортсмены ваших групп. Нажмите на имя, чтобы открыть карточку спортсмена.'} />
    {editor ? <View style={{ marginTop: 8 }}>
      <Button title="Добавить спортсмена" icon="plus" large onPress={onAddAthlete} />
      <Row icon="athletes" title={`Без группы: ${unassigned}`} subtitle="Назначить спортсменам зал и группу" onPress={onOpenUnassigned} />
    </View> : null}
    <TrainingManagement collections={data.collections} staff={data.staff} accent={accent} onCommand={add} onAthletePress={onAthletePress} />
  </View>;
}
