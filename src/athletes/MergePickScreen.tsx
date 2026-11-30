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

/** «Поиск дубликата» (0.9.1, administrator): any other record of the federation, found by name. */
export function MergePickScreen({ athleteId, collections, accent, onPick, onBack }: MergePickScreenProps) {
  const ui = useUi();
  const [query, setQuery] = useState('');
  const athlete = (collections.athletes || []).find(a => sameId(a.id, athleteId));
  const { rows, more } = mergeCandidates(collections, athleteId, query);
  return <View testID="merge-pick-screen" style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Поиск дубликата" purpose={athlete ? `Карточка № ${athlete.id} · ${entityName(athlete)}. Выберите вторую запись для сравнения.` : 'Выберите вторую запись.'} onBack={onBack} />
      <Field testID="merge-pick-search" label="ФИО, дата рождения или № карточки" value={query} onChangeText={setQuery} placeholder="Например, Иванов или № 125" autoCapitalize="words" />
      {!query.trim() && rows.length > 0 ? <Text style={ui.label}>Возможные совпадения</Text> : null}
      {!rows.length ? query.trim()
        ? <Empty title="Совпадений нет" detail="Попробуйте часть фамилии или дату рождения. Записи, которые ещё не отправлены на сервер, появятся после синхронизации." />
        : <Text style={ui.help}>Автоматических совпадений нет. Введите данные второй карточки, чтобы найти её вручную.</Text> : null}
      {rows.map(row => <View key={row.id} style={ui.card}>
        <Text style={ui.strong}>{row.name}</Text>
        <Text style={ui.help}>Карточка № {row.id} · {row.birth || 'дата рождения не указана'}</Text>
        <Text style={ui.help}>{row.groups || 'не состоит в группах'}</Text>
        <Btn testID={`merge-pick-${row.id}`} title="Сравнить карточки" accessibilityLabel={`Сравнить с карточкой № ${row.id}, ${row.name}`} kind="primary" accent={accent} onPress={() => { const pairId = mergePairId(athleteId, row.id); if (pairId) onPick(pairId); }} />
      </View>)}
      {more > 0 ? <Text style={ui.help}>Показаны первые {rows.length}. Ещё {more}: уточните поиск.</Text> : null}
    </ScrollView>
  </View>;
}
