import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Collections, Entity, Role, asText, entityName } from '../types';
import { maskDateInput, useUiTheme } from '../ui';
import { formatRuDate } from '../athletes/athleteStats';
import { Btn, Chip, Field, OnCommand, Section, confirmAction, useUi, useCommandRunner } from '../athletes/athleteUi';
import type { Palette } from '../ui/appearance';
import {
  ANONYMIZE_CONFIRMATION, CONSENT_FORM_LABELS, CONSENT_STATUS_LABELS, ConsentForm, ConsentStatus, buildAnonymize, buildConsentRecord, buildConsentRevoke,
  canAnonymize, canRecordConsent, consentState, isAnonymized, isRevoked, localDay,
} from './consentRules';

/** Badge colours of a consent status in the current palette. */
function tone(colors: Palette, status: ConsentStatus): { background: string; color: string } {
  return {
    given: { background: colors.successBg, color: colors.success }, website: { background: colors.infoBg, color: colors.info },
    revoked: { background: colors.dangerBg, color: colors.danger }, none: { background: colors.warningBg, color: colors.warning },
  }[status];
}
const pick = (row: Entity, camel: string, snake: string) => asText(row[camel] ?? row[snake]);

function rowText(row: Entity): string {
  const form = CONSENT_FORM_LABELS[pick(row, 'form', 'form')] || 'согласие';
  const contract = pick(row, 'contractNumber', 'contract_number');
  return [
    `${form[0].toUpperCase()}${form.slice(1)} от ${formatRuDate(pick(row, 'signedOn', 'signed_on')) || '—'}`,
    contract ? `договор № ${contract}` : '',
    pick(row, 'validUntil', 'valid_until') ? `действует до ${formatRuDate(pick(row, 'validUntil', 'valid_until'))}` : '',
    pick(row, 'givenBy', 'given_by') ? `подписал(а) ${pick(row, 'givenBy', 'given_by')}` : '',
  ].filter(Boolean).join(' · ');
}

type Props = { athlete: Entity; collections: Collections; role: Role; accent: string; onCommand: OnCommand; former?: boolean };

/** «Согласие на обработку данных» in the athlete card (152-ФЗ): status, record a signed form, revoke. */
export function ConsentBlock({ athlete, collections, role, accent, onCommand, former }: Props) {
  const { colors } = useUiTheme();
  const ui = useUi();
  const [mode, setMode] = useState<'view' | 'record' | 'revoke'>('view');
  const [form, setForm] = useState<ConsentForm>('paper');
  const [signedOn, setSignedOn] = useState(''); const [validUntil, setValidUntil] = useState(''); const [givenBy, setGivenBy] = useState('');
  const [reason, setReason] = useState(''); const [notice, setNotice] = useState(''); const [historyOpen, setHistoryOpen] = useState(false);
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const state = consentState(collections, athlete.id);
  const anonymized = isAnonymized(athlete);
  const editable = canRecordConsent(role) && !former && !anonymized;
  const pending = state.rows.some(row => row.pendingSync === true);
  const current = state.current;

  function openRecord() {
    const family = (collections.families || []).find(f => asText(f.id) === asText(athlete.familyId ?? athlete.family_id));
    setForm('paper'); setSignedOn(formatRuDate(localDay())); setValidUntil(''); setGivenBy(asText(family?.representativeName ?? family?.representative_name));
    setError(''); setNotice(''); setMode('record');
  }
  async function save() {
    if (await run([buildConsentRecord(athlete, { form, signedOn, validUntil, givenBy })])) { setMode('view'); setNotice('Согласие записано.'); }
  }
  function revoke() {
    const draft = buildConsentRevoke(athlete, reason);
    if (!draft.ok) { setError(draft.error); return; }
    confirmAction('Отозвать согласие?', `Все согласия ${entityName(athlete)} будут отмечены отозванными. Причина: «${reason.trim()}».`, 'Отозвать',
      () => void run([draft]).then(ok => { if (ok) { setMode('view'); setNotice('Согласие отозвано.'); } }));
  }

  const statusText = state.status === 'none' && state.expired ? 'нет (срок истёк)' : CONSENT_STATUS_LABELS[state.status];
  return <Section title="Согласие на обработку данных" hint="По 152-ФЗ: согласие родителя на обработку персональных данных ребёнка.">
    <View testID="consent-status" accessibilityLabel={`Согласие на обработку данных: ${statusText}`} style={[ui.badge, { backgroundColor: tone(colors, state.status).background }]}>
      <Text style={[ui.badgeText, { color: tone(colors, state.status).color }]}>Согласие: {statusText}{pending ? ' · ждёт отправки' : ''}</Text>
    </View>
    {current && state.status !== 'revoked' ? <Text style={ui.help}>{rowText(current)}</Text> : null}
    {state.status === 'website' ? <Text style={ui.help}>Родитель принял оферту на сайте: в ней есть согласие на обработку данных. Бумажное согласие можно записать дополнительно.</Text> : null}
    {state.status === 'revoked' && current ? <Text style={[ui.help, { color: colors.danger }]}>Отозвано {formatRuDate(pick(current, 'revokedOn', 'revoked_on'))}{pick(current, 'revokeReason', 'revoke_reason') ? `: ${pick(current, 'revokeReason', 'revoke_reason')}` : ''}</Text> : null}
    {state.status === 'none' || state.status === 'revoked' ? <Text style={ui.help}>Без согласия данные спортсмена нельзя передавать третьим лицам, например в заявке на турнир.</Text> : null}
    {notice ? <Text style={[ui.help, { color: colors.success }]} accessibilityLiveRegion="polite">{notice}</Text> : null}
    {error && mode === 'view' ? <Text style={ui.error}>{error}</Text> : null}

    {editable && mode === 'view' ? <Btn testID="consent-record" accent={accent} title="Записать согласие" accessibilityLabel={`Записать согласие на обработку данных: ${entityName(athlete)}`} onPress={openRecord} /> : null}
    {editable && mode === 'view' && (state.status === 'given' || state.status === 'website')
      ? <Btn testID="consent-revoke" kind="quiet" accent={accent} title="Отозвать согласие" onPress={() => { setReason(''); setError(''); setNotice(''); setMode('revoke'); }} /> : null}

    {mode === 'record' ? <View style={ui.card}>
      <Text style={ui.label}>Форма согласия</Text>
      <View style={ui.chips}>
        <Chip testID="consent-form-paper" label="На бумаге" selected={form === 'paper'} accent={accent} onPress={() => setForm('paper')} />
        <Chip testID="consent-form-electronic" label="Электронное" selected={form === 'electronic'} accent={accent} onPress={() => setForm('electronic')} />
      </View>
      <Field testID="consent-signed-on" label="Дата подписания (ДД.ММ.ГГГГ)" value={signedOn} onChangeText={value => setSignedOn(maskDateInput(value))} keyboardType="numbers-and-punctuation" maxLength={10} />
      <Field testID="consent-valid-until" label="Действует до (пусто — бессрочно)" value={validUntil} onChangeText={value => setValidUntil(maskDateInput(value))} keyboardType="numbers-and-punctuation" maxLength={10} />
      <Field testID="consent-given-by" label="Кто подписал (родитель или законный представитель)" value={givenBy} onChangeText={setGivenBy} autoCapitalize="words" maxLength={255} />
      <Text style={ui.help}>Подписанный бланк храните в документах клуба: загрузка фото или PDF бланка в приложение пока не поддерживается.</Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Btn testID="consent-save" kind="primary" accent={accent} disabled={busy} title={busy ? 'Сохраняем…' : 'Сохранить согласие'} onPress={() => void save()} />
      <Btn kind="quiet" accent={accent} title="Отмена" onPress={() => { setError(''); setMode('view'); }} />
    </View> : null}

    {mode === 'revoke' ? <View style={ui.card}>
      <Field testID="consent-revoke-reason" label="Почему отзывают согласие?" value={reason} onChangeText={setReason} placeholder="Например: заявление родителя от 15.10.2026" multiline maxLength={1000} />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Btn testID="consent-revoke-submit" kind="danger" accent={accent} disabled={busy} title={busy ? 'Сохраняем…' : 'Отозвать согласие'} onPress={revoke} />
      <Btn kind="quiet" accent={accent} title="Не отзывать" onPress={() => { setError(''); setMode('view'); }} />
    </View> : null}

    {state.rows.length > 1 || (state.rows.length && state.status === 'revoked') ? <>
      <Btn kind="quiet" accent={accent} title={historyOpen ? 'Скрыть историю согласий' : `История согласий (${state.rows.length})`} onPress={() => setHistoryOpen(!historyOpen)} />
      {historyOpen ? state.rows.map(row => <View key={asText(row.id)} style={ui.row}>
        <Text style={[ui.text, isRevoked(row) && { color: colors.muted }]}>{rowText(row)}</Text>
        <Text style={ui.help}>{[pick(row, 'recordedByName', 'recorded_by_name') ? `записал(а) ${pick(row, 'recordedByName', 'recorded_by_name')}` : '',
          isRevoked(row) ? `отозвано ${formatRuDate(pick(row, 'revokedOn', 'revoked_on'))}` : '', row.pendingSync === true ? 'ждёт отправки' : ''].filter(Boolean).join(' · ')}</Text>
      </View>) : null}
    </> : null}
  </Section>;
}

/**
 * Administrator's «Удалить персональные данные» of an athlete who no longer trains (data subject request, irreversible):
 * the card keeps payments, attendance and results under «Удалено по запросу». Confirmed by typing УДАЛИТЬ.
 */
export function AnonymizeBlock({ athlete, role, accent, onCommand }: { athlete: Entity; role: Role; accent: string; onCommand: OnCommand }) {
  const ui = useUi();
  const [typed, setTyped] = useState('');
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  if (isAnonymized(athlete) || athlete.anonymizedPending === true) return <Section title="Персональные данные">
    <Text style={ui.help}>Персональные данные удалены по запросу{athlete.anonymizedPending === true ? ' · ждёт отправки' : ''}. Оплаты, посещения и результаты сохранены без имени.</Text>
  </Section>;
  if (!canAnonymize(role, athlete)) return null;
  function submit() {
    const draft = buildAnonymize(athlete, typed, role);
    if (!draft.ok) { setError(draft.error); return; }
    confirmAction('Удалить персональные данные?', `Имя, дата рождения, паспорт, телефоны и заметки ${entityName(athlete)} будут заменены на «Удалено по запросу». Это нельзя отменить.`, 'Удалить навсегда',
      () => void run([draft]).then(ok => { if (ok) setTyped(''); }));
  }
  return <Section title="Удаление персональных данных" hint="По запросу родителя (152-ФЗ). Только для спортсмена, который больше не занимается. Отменить нельзя.">
    <Field testID="athlete-anonymize-confirm" label={`Чтобы подтвердить, введите слово ${ANONYMIZE_CONFIRMATION}`} value={typed} onChangeText={value => { setTyped(value); setError(''); }} autoCapitalize="characters" maxLength={20} />
    {error ? <Text style={ui.error}>{error}</Text> : null}
    <Btn testID="athlete-anonymize" kind="danger" accent={accent} disabled={busy || typed.trim() !== ANONYMIZE_CONFIRMATION} title={busy ? 'Удаляем…' : 'Удалить персональные данные'} onPress={submit} />
  </Section>;
}
