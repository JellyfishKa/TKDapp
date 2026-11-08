import React from 'react';
import { View } from 'react-native';
import { useNavigation } from '../navigation';
import { Collections } from '../types';
import { Notice, useUiTheme } from '../ui';
import { pairsOfAthlete } from './duplicates';
import { cardNotice } from './mergeView';
import { Btn } from './athleteUi';

/** 0.9.0 on the athlete card: one warning per possible duplicate of this athlete; «Сравнить» opens the merge screen. */
export function DuplicateNotice({ collections, athleteId }: { collections: Collections; athleteId: unknown }) {
  const nav = useNavigation();
  const { accent } = useUiTheme();
  return <>
    {pairsOfAthlete(collections, athleteId).map(pair => {
      const notice = cardNotice(pair, athleteId);
      return <View key={pair.id}>
        <Notice tone="warning" title={notice.title} detail={notice.detail} />
        {notice.action ? <Btn testID={`duplicate-notice-${pair.id}`} title={notice.action} accent={accent} onPress={() => nav.navigate({ name: 'athleteMerge', pairId: pair.id })} /> : null}
      </View>;
    })}
  </>;
}
