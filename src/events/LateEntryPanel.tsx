import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import { asText, Collections, Entity, entityName, sameId, Staff } from '../types';
import { Button, confirmAction, Field, Notice, Row, Section, space, useBlockStyles } from '../ui';
import { buildLateEntryDecision, buildLateEntryRequest, canDecideLate, lateRequestCandidates, lateRequestsFor, lateStatusLabel } from './lateEntries';

type Props = { collections: Collections; staff: Staff; event: Entity; onCommand: OnCommand };

/**
 * 0.9.0 «Запросы после срока» on the tournament and camp cards. After the registration deadline a coach or a leader asks
 * for an athlete to be added (the list of candidates, an optional note); the administrator and the club leader see the
 * requests and approve or decline them. The parent's invitation follows an approval.
 */
export function LateEntryPanel({ collections, staff, event, onCommand }: Props) {
  const blockStyles = useBlockStyles();
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const asking = staff.role === 'coach' || staff.role === 'club_leader';
  const requests = lateRequestsFor(collections, event.id);
  const candidates = asking ? lateRequestCandidates(collections, staff, event) : [];
  const nameOf = (athleteId: unknown) => {
    const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId));
    return athlete ? entityName(athlete) : `Спортсмен № ${asText(athleteId)}`;
  };

  function ask(athlete: Entity) {
    const draft = buildLateEntryRequest(collections, staff.role, event, athlete.id, note);
    if (!draft.ok) { setError(draft.error); return; }
    confirmAction('Отправить запрос?', `${entityName(athlete)} будет добавлен после одобрения, родитель получит приглашение.`, 'Отправить',
      () => void run([draft]).then(done => { if (done) { setNote(''); setOpen(false); } }), false);
  }
  function decide(request: Entity, approve: boolean) {
    void run([buildLateEntryDecision(staff.role, request, approve)]);
  }

  return <Section title="Запросы после срока" count={requests.length || undefined}>
    {asking ? <Text style={blockStyles.help}>Срок заявки прошёл. Попросите администратора федерации или руководителя клуба добавить спортсмена.</Text> : null}
    {requests.map(request => {
      const pending = asText(request.status) === 'pending';
      const by = asText(request.requestedByName ?? request.requested_by_name);
      const detail = [lateStatusLabel(request.status), asText(request.note), by ? `запросил: ${by}` : ''].filter(Boolean).join(' · ');
      return <View key={asText(request.id)}>
        <Row title={nameOf(request.athleteId ?? request.athlete_id)} subtitle={detail} />
        {pending && canDecideLate(staff.role) ? <View style={{ flexDirection: 'row', gap: space.s }}>
          <Button testID={`late-approve-${asText(request.id)}`} title="Одобрить" icon="check" disabled={busy} onPress={() => decide(request, true)} />
          <Button testID={`late-decline-${asText(request.id)}`} title="Отклонить" kind="outline" disabled={busy} onPress={() => decide(request, false)} />
        </View> : null}
      </View>;
    })}
    {asking ? <View style={{ marginTop: space.m }}>
      <Button testID="late-request" title={open ? 'Скрыть список' : 'Попросить добавить спортсмена'} kind="outline" icon={open ? undefined : 'plus'}
        onPress={() => { setError(''); setOpen(value => !value); }} />
      {open ? <View>
        <Field testID="late-note" label="Комментарий (необязательно)" value={note} onChangeText={setNote} maxLength={200} />
        {candidates.length ? candidates.slice(0, 50).map(athlete => <Row key={asText(athlete.id)} testID={`late-candidate-${asText(athlete.id)}`}
          title={entityName(athlete)} right="Попросить" rightIsAction onPress={() => ask(athlete)} />)
          : <Text style={blockStyles.help}>Некого просить: все спортсмены уже в заявке или ждут решения.</Text>}
      </View> : null}
    </View> : null}
    {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
  </Section>;
}
