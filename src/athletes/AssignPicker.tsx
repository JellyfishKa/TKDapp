import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Collections, asText, entityName, sameId } from '../types';
import { groupCoaches, groupsOfPoint, pointsByClub } from './athleteStats';
import { ScreenHeader } from '../ui';
import { Btn, Chip, useUi } from './athleteUi';
import { webForm } from '../ui/webLayout';

type Props = {
  collections: Collections; accent: string; title: string; athleteName?: string;
  initialPointId?: string; busy?: boolean; error?: string;
  onCancel: () => void; onConfirm: (pointId: string, groupId: string | null) => void;
};
/** Full-screen hall → group picker (group optional, coach names shown). */
export function AssignPicker({ collections, accent, title, athleteName, initialPointId = '', busy, error, onCancel, onConfirm }: Props) {
  const ui = useUi();
  const [choice, setPoint] = useState(initialPointId); const [groupId, setGroup] = useState('');
  // Shown inside a full-screen Modal (edge-to-edge): keep the bar and buttons clear of the status and navigation bars.
  const insets = useSafeAreaInsets();
  const clubs = pointsByClub(collections);
  // 0.8.1: an archived home hall is not offered (no chip), so it is not preselected either: saving it would put
  // the athlete back into an archived hall.
  const pointId = clubs.some(club => club.points.some(p => sameId(p.id, choice))) ? choice : '';
  const groups = pointId ? groupsOfPoint(collections, pointId) : [];
  const point = (collections.points || []).find(p => sameId(p.id, pointId));
  return <View style={[ui.screen, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
    <ScrollView contentContainerStyle={[ui.content, webForm, { paddingBottom: insets.bottom + 40 }]} keyboardShouldPersistTaps="handled">
      <ScreenHeader title={title} purpose="Выберите зал и, если нужно, группу." onBack={onCancel} />
      {athleteName ? <Text style={ui.strong}>{athleteName}</Text> : null}
      <Text style={ui.help}>Сначала выберите зал, затем группу. Группу можно не выбирать — тогда спортсмен останется в списке «Без группы» этого зала.</Text>
      <Text style={ui.label}>1. Зал</Text>
      {clubs.length ? clubs.map(club => <View key={club.clubName}><Text style={ui.help}>{club.clubName}</Text><View style={ui.chips}>
        {club.points.map(p => <Chip key={asText(p.id)} testID={`assign-hall-${asText(p.id)}`} label={entityName(p)} selected={sameId(p.id, pointId)} accent={accent} onPress={() => { setPoint(asText(p.id)); setGroup(''); }} />)}
      </View></View>) : <Text style={ui.help}>Залов пока нет. Их добавляет администратор в разделе «Ещё → Настройка клубов и залов».</Text>}
      {point ? <><Text style={[ui.label, { marginTop: 16 }]}>2. Группа (необязательно)</Text><View style={ui.chips}>
        <Chip testID="assign-group-none" label="Без группы" selected={!groupId} accent={accent} onPress={() => setGroup('')} />
        {groups.map(g => { const coaches = groupCoaches(collections, g.id); return <Chip key={asText(g.id)} testID={`assign-group-${asText(g.id)}`} label={entityName(g)} detail={coaches.length ? `Тренер: ${coaches.join(', ')}` : 'Тренер не назначен'} selected={sameId(g.id, groupId)} accent={accent} onPress={() => setGroup(asText(g.id))} />; })}
      </View>{!groups.length ? <Text style={ui.help}>В этом зале пока нет групп.</Text> : null}</> : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Btn testID="assign-save" kind="primary" accent={accent} title={busy ? 'Сохраняем…' : 'Сохранить'} disabled={!pointId || busy} onPress={() => onConfirm(pointId, groupId || null)} />
      <Btn kind="quiet" accent={accent} title="Отмена" onPress={onCancel} />
    </ScrollView></View>;
}
