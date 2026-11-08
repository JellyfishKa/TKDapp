import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Chip, OnCommand, useCommandRunner, useUi } from '../athletes/athleteUi';
import { featureOn } from '../license';
import { useLicense } from '../licenseContext';
import { PARENT_BOT_OFF_TEXT } from '../parents/parentBot';
import { asText, Collections, Entity, entityName, sameId, Staff } from '../types';
import { Button, confirmAction, Notice, Row, Section, space, useBlockStyles } from '../ui';
import { entryStatusLabel } from '../screens/model';
import { buildTripInvite, deadlineDrops, inviteConfirmTitle, inviteGroupChoices, inviteGroupsPreview } from './tripInvite';

type InviteProps = { collections: Collections; staff: Staff; event: Entity; accent: string; onCommand: OnCommand };

/**
 * 0.9.0 «Пригласить группы» on the tournament and camp cards: every training athlete of the chosen groups without an
 * entry gets one, and the parents get the VK invitation with «Участвуем» (trip.inviteGroups, also offline).
 */
export function TripInvitePanel({ collections, staff, event, accent, onCommand }: InviteProps) {
  const ui = useUi();
  const blockStyles = useBlockStyles();
  const { license } = useLicense();
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const enabled = featureOn(license, 'parents');
  const groups = inviteGroupChoices(collections, staff, event);
  const preview = inviteGroupsPreview(collections, event, chosen);

  function toggle(groupId: string) {
    setError('');
    setChosen(current => (current.includes(groupId) ? current.filter(item => item !== groupId) : [...current, groupId]));
  }
  function invite() {
    const draft = buildTripInvite(collections, staff.role, event, chosen);
    if (!draft.ok) { setError(draft.error); return; }
    const count = preview.invite.length;
    confirmAction(inviteConfirmTitle(count), 'Родители получат в VK приглашение с кнопкой «Участвуем».', 'Пригласить',
      () => void run([draft]).then(done => { if (done) { setChosen([]); setOpen(false); } }), false);
  }

  return <View style={{ marginTop: space.l }}>
    <Button testID="trip-invite" title={open ? 'Скрыть приглашение групп' : 'Пригласить группы'} kind="outline" icon={open ? undefined : 'send'}
      onPress={() => { setError(''); setOpen(value => !value); }} />
    {open ? !enabled ? <Notice tone="warning" title={PARENT_BOT_OFF_TEXT} /> : <View>
      <Text style={blockStyles.help}>Родители получат в VK приглашение с кнопкой «Участвуем».</Text>
      {groups.length ? <View style={ui.chips}>
        {groups.map(group => <Chip key={asText(group.id)} testID={`trip-invite-group-${asText(group.id)}`} label={entityName(group)} accent={accent}
          selected={chosen.includes(asText(group.id))} onPress={() => toggle(asText(group.id))} />)}
      </View> : <Text style={blockStyles.help}>Нет групп, которые можно пригласить.</Text>}
      {chosen.length ? <Text testID="trip-invite-preview" style={blockStyles.help}>{`Будет приглашено: ${preview.invite.length}. Уже в заявке: ${preview.already}.`}</Text> : null}
      {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
      <Button testID="trip-invite-send" title={preview.invite.length ? `Пригласить: ${preview.invite.length}` : 'Пригласить'} icon="send" disabled={busy}
        onPress={invite} style={{ marginTop: space.s }} />
    </View> : null}
  </View>;
}

/** «Сняты по сроку»: the athletes taken out at the deadline because no parent confirmed; nothing when there are none. */
export function DeadlineDrops({ collections, eventId }: { collections: Collections; eventId: unknown }) {
  const drops = deadlineDrops(collections, eventId);
  if (!drops.length) return null;
  const name = (athleteId: unknown) => {
    const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
    return athlete ? entityName(athlete) : `Спортсмен № ${asText(athleteId)}`;
  };
  return <Section title="Сняты по сроку" count={drops.length}>
    {drops.map(entry => <Row key={asText(entry.id)} title={name(entry.athleteId ?? entry.athlete_id)}
      subtitle={entryStatusLabel(entry.status, entry.withdrawnReason ?? entry.withdrawn_reason)} />)}
  </Section>;
}
