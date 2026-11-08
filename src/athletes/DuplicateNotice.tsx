import React from 'react';
import { View } from 'react-native';
import { useNavigation } from '../navigation';
import { Collections, Role } from '../types';
import { Notice, useUiTheme } from '../ui';
import { pairsOfAthlete } from './duplicates';
import { cardNotice } from './mergeView';
import { Btn } from './athleteUi';

/**
 * 0.9.0 on the athlete card: one warning per possible duplicate of this athlete; «Сравнить» opens the merge screen
 * (for a pair under review only the administrator gets it, to decide the payment).
 */
export function DuplicateNotice({ collections, athleteId, role }: { collections: Collections; athleteId: unknown; role: Role }) {
  const nav = useNavigation();
  const { accent } = useUiTheme();
  return <>
    {pairsOfAthlete(collections, athleteId).map(pair => {
      const notice = cardNotice(pair, athleteId, role);
      return <View key={pair.id}>
        <Notice tone="warning" title={notice.title} detail={notice.detail} />
        {notice.action ? <Btn testID={`duplicate-notice-${pair.id}`} title={notice.action} accent={accent}
          onPress={() => nav.navigate({ name: 'athleteMerge', pairId: pair.id, reviewId: pair.review?.id })} /> : null}
      </View>;
    })}
  </>;
}
