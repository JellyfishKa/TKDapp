import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Collections, Entity, Role, asText, entityName, sameId } from '../types';
import { buildAssignPoint, buildMembershipToggle } from './athleteForm';
import { ageLabel, ageOn, athleteStatus, canEditAthletes, unassignedAthletes } from './athleteStats';
import { AssignPicker } from './AssignPicker';
import { PendingAthlete, nameMatches } from './placement';
import { ScreenHeader, useUiTheme } from '../ui';
import { Btn, Chip, OnCommand, useUi, useCommandRunner } from './athleteUi';

export type UnassignedAthletesProps = {
  collections: Collections; role: Role; accent: string; onCommand: OnCommand;
  onOpenAthlete?: (athleteId: string | number) => void;
  /** Shows a back bar when the list is opened as its own screen. */
  onBack?: () => void;
  /** 0.8.1: athletes added on this phone and not sent yet (pendingNewAthletes of the outbox). */
  pending?: PendingAthlete[];
};

/** «Без группы» (0.8.5: was «Не распределены», now one name with the «Сегодня» counter): athletes without an active group (./placement); one tap «Назначить» opens the hall → group picker. */
export function UnassignedAthletes({ collections, role, accent, onCommand, onOpenAthlete, onBack, pending = [] }: UnassignedAthletesProps) {
  const { colors } = useUiTheme();
  const ui = useUi();
  const [search, setSearch] = useState(''); const [withoutHall, setWithoutHall] = useState(false); const [includeInactive, setIncludeInactive] = useState(false);
  const [target, setTarget] = useState<Entity | null>(null); const [notice, setNotice] = useState('');
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const editor = canEditAthletes(role);
  const all = unassignedAthletes(collections, search, includeInactive, role);
  const items = withoutHall ? all.filter(item => !item.hasPoint) : all;
  const hallless = all.filter(item => !item.hasPoint).length;
  // Added on this phone without a group: listed apart until the sync gives them a server id.
  const waiting = editor ? pending.filter(item => !item.groupId && (!withoutHall || !item.pointId) && nameMatches({ id: item.commandId, fullName: item.name }, search)) : [];

  async function assign(pointId: string, groupId: string | null) {
    if (!target) return;
    const drafts = [];
    if (!sameId(target.homePointId, pointId)) drafts.push(buildAssignPoint(target, pointId));
    if (groupId) drafts.push(buildMembershipToggle(collections, groupId, target.id, true));
    if (!drafts.length) { setTarget(null); return; }
    if (await run(drafts)) {
      const point = (collections.points || []).find(p => sameId(p.id, pointId)); const group = (collections.groups || []).find(g => sameId(g.id, groupId));
      setNotice(`${entityName(target)}: ${group ? `группа «${entityName(group)}»` : `зал «${point ? entityName(point) : pointId}»`}. Изменение сохранено на этом устройстве и отправится на сервер, когда будет интернет.`);
      setTarget(null);
    }
  }

  return <View style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Без группы" purpose="Спортсмены без группы: назначьте им зал и группу, чтобы тренер видел их в списке." onBack={onBack} />
      <TextInput accessibilityLabel="Поиск спортсмена" value={search} onChangeText={setSearch} placeholder="Поиск по фамилии или имени" placeholderTextColor={colors.faint} style={[ui.input, { marginVertical: 8 }]} />
      <View style={ui.chips}>
        <Chip testID="unassigned-filter-all" label={`Все (${all.length})`} selected={!withoutHall} accent={accent} onPress={() => setWithoutHall(false)} />
        <Chip testID="unassigned-filter-no-hall" label={`Без зала (${hallless})`} selected={withoutHall} accent={accent} onPress={() => setWithoutHall(true)} />
        <Chip testID="unassigned-filter-inactive" label={includeInactive ? '✓ Показаны неактивные' : 'Показать неактивных'} selected={includeInactive} accent={accent} onPress={() => setIncludeInactive(!includeInactive)} />
      </View>
      {notice ? <Text style={[ui.help, { color: colors.success }]} accessibilityLiveRegion="polite">{notice}</Text> : null}
      {!editor ? <Text style={ui.help}>Назначать зал и группу может руководитель клуба или администратор.</Text> : null}
      {items.map(({ athlete, point }) => {
        const age = ageLabel(ageOn(athlete.birthDate)); const inactive = athleteStatus(athlete) === 'inactive'; const pending = athlete.pendingSync === true;
        return <View key={asText(athlete.id)} style={[ui.row, ui.rowLine]}>
          <Pressable testID={`unassigned-open-${asText(athlete.id)}`} accessibilityRole="button" accessibilityLabel={`Открыть карточку: ${entityName(athlete)}`} disabled={!onOpenAthlete} onPress={() => onOpenAthlete?.(athlete.id)} style={{ flex: 1, minHeight: 48, justifyContent: 'center' }}>
            <Text style={ui.strong}>{entityName(athlete)}{onOpenAthlete ? ' ›' : ''}</Text>
            <Text style={ui.help}>{[age, point ? entityName(point) : 'Зал не назначен', inactive ? 'не занимается' : '', pending ? 'ожидает отправки' : ''].filter(Boolean).join(' · ')}</Text>
          </Pressable>
          {editor ? <Btn testID={`unassigned-assign-${asText(athlete.id)}`} kind="outline" accent={accent} title={pending ? 'Ждёт отправки' : 'Назначить'} accessibilityLabel={pending ? `${entityName(athlete)}: изменение ждёт отправки` : `Назначить зал и группу: ${entityName(athlete)}`} disabled={busy || pending} onPress={() => { setError(''); setNotice(''); setTarget(athlete); }} /> : null}
        </View>;
      })}
      {waiting.length ? <View testID="unassigned-pending-new" style={ui.card}><Text style={ui.strong}>Ждут отправки на сервер: {waiting.length}</Text>
        <Text style={ui.help}>{waiting.map(item => item.name).join(', ')}. Назначить группу можно после синхронизации.</Text></View> : null}
      {!items.length ? <View style={ui.card}><Text style={ui.strong}>{search ? 'Никого не нашли' : withoutHall && all.length ? 'Все без группы уже с залом' : 'Все распределены'}</Text>
        <Text style={ui.help}>{search ? 'Измените поиск или фильтры.' : withoutHall && all.length ? 'Нажмите «Все», чтобы назначить им группу.' : 'Новые спортсмены без группы появятся здесь.'}</Text></View> : null}
    </ScrollView>
    {target ? <Modal visible animationType="slide" onRequestClose={() => setTarget(null)}>
      <AssignPicker collections={collections} accent={accent} title="Назначить зал и группу" athleteName={entityName(target)} initialPointId={asText(target.homePointId ?? '')}
        busy={busy} error={error} onCancel={() => { setError(''); setTarget(null); }} onConfirm={(pointId, groupId) => void assign(pointId, groupId)} />
    </Modal> : null}
  </View>;
}
