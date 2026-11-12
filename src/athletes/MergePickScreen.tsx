import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Collections, entityName, sameId } from '../types';
import { Empty, ScreenHeader } from '../ui';
import { Btn, Field, useUi } from './athleteUi';
import { mergeCandidates, mergePairId } from './mergePick';

export type MergePickScreenProps = {
  athleteId: string | number; collections: Collections; accent: string;
  /** Opens the merge screen of the pair (`<smaller id>:<larger id>`). */
  onPick: (pairId: string) => void;
  onBack: () => void;
};

/** «С какой записью объединить?» (0.9.1, administrator): any other record of the federation, found by name. */
export function MergePickScreen({ athleteId, collections, accent, onPick, onBack }: MergePickScreenProps) {
  const ui = useUi();
  const [query, setQuery] = useState('');
  const athlete = (collections.athletes || []).find(a => sameId(a.id, athleteId));
  const { rows, more } = mergeCandidates(collections, athleteId, query);
  return <View testID="merge-pick-screen" style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="С какой записью объединить?" purpose={athlete ? `Выберите вторую запись для «${entityName(athlete)}». Сравнить и подтвердить можно на следующем экране.` : 'Выберите вторую запись.'} onBack={onBack} />
      <Field testID="merge-pick-search" label="Поиск" value={query} onChangeText={setQuery} placeholder="Фамилия или имя" autoCapitalize="words" />
      {!rows.length ? <Empty title="Никого не нашли" detail="Проверьте написание. Записи, которые ещё не отправлены на сервер, объединить нельзя." /> : null}
      {rows.map(row => <View key={row.id} style={ui.card}>
        <Text style={ui.strong}>{row.name}</Text>
        <Text style={ui.help}>{row.birth ? `родился(ась) ${row.birth}` : 'дата рождения не указана'}</Text>
        <Text style={ui.help}>{row.groups || 'не состоит в группах'}</Text>
        <Btn testID={`merge-pick-${row.id}`} title="Выбрать" kind="primary" accent={accent} onPress={() => { const pairId = mergePairId(athleteId, row.id); if (pairId) onPick(pairId); }} />
      </View>)}
      {more > 0 ? <Text style={ui.help}>Показаны первые {rows.length}. Ещё {more}: уточните поиск.</Text> : null}
    </ScrollView>
  </View>;
}
