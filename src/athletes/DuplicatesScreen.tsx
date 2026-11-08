import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Collections, Role } from '../types';
import { Empty, ScreenHeader } from '../ui';
import { buildDuplicateDismiss, canDismissPair, duplicatePairs, type DuplicatePair } from './duplicates';
import { pairLines } from './mergeView';
import { Btn, OnCommand, confirmAction, useCommandRunner, useUi } from './athleteUi';

export type DuplicatesScreenProps = {
  collections: Collections; role: Role; accent: string; onCommand: OnCommand;
  /** Opens the merge screen of a pair; `reviewId` = the administrator checks a merge waiting for the payment decision. */
  onOpenMerge: (pairId: string, reviewId?: string) => void;
  onBack: () => void;
};

/** «Возможные дубли» (0.9.0): pairs of records with the same surname, name and birth date. «Это разные люди» works offline. */
export function DuplicatesScreen({ collections, role, accent, onCommand, onOpenMerge, onBack }: DuplicatesScreenProps) {
  const ui = useUi();
  const { busy, error, run } = useCommandRunner(onCommand);
  const pairs = duplicatePairs(collections);
  const admin = role === 'federation_admin';

  function dismiss(pair: DuplicatePair) {
    confirmAction('Это разные люди?', 'Подсказка больше не появится, пока не изменятся имя или дата рождения одной из записей.', 'Да, разные',
      () => void run([buildDuplicateDismiss(pair, role)]));
  }

  return <View testID="duplicates-screen" style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Возможные дубли" purpose="Записи с одинаковыми фамилией, именем и датой рождения. Сравните и объедините, если это один человек." onBack={onBack} />
      {error ? <Text style={ui.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      {!pairs.length ? <Empty title="Возможных дублей нет" detail="Новые появятся здесь сами, например после оформления на сайте." /> : null}
      {pairs.map(pair => {
        const lines = pairLines(pair);
        // A merge under review waits for the administrator; the others only see that it waits.
        const reviewId = admin ? pair.review?.id : undefined;
        return <View key={pair.id} style={ui.card}>
          <Text style={ui.strong}>{lines.names}</Text>
          <Text style={ui.help}>{lines.detail}</Text>
          {lines.review ? <Text style={ui.text}>{lines.review}</Text> : null}
          {reviewId ? <Btn testID={`duplicate-open-${pair.id}`} title="Проверить оплату" kind="primary" accent={accent} onPress={() => onOpenMerge(pair.id, reviewId)} />
            : pair.canMerge && !pair.review ? <Btn testID={`duplicate-open-${pair.id}`} title="Сравнить и объединить" kind="primary" accent={accent} onPress={() => onOpenMerge(pair.id)} /> : null}
          {canDismissPair(pair, role) ? <Btn testID={`duplicate-dismiss-${pair.id}`} title="Это разные люди" accent={accent} disabled={busy} onPress={() => dismiss(pair)} /> : null}
        </View>;
      })}
    </ScrollView>
  </View>;
}
