import React, { useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { Text, View } from 'react-native';
import { createEventCharge, remindEventCharge } from './api';
import { CHARGE_PAID_TEXT, buildChargeCancel, chargeCancelBlock, dueDateEndIso, parseAmountKopecks } from './billingRules';
import { deleteMeta, getMeta, getSession, putMeta } from './local';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';
import { Button, Card, Chips, Empty, Field, Notice, Section, UiThemeProvider, useBlockStyles, confirmAction, date, dateInputError, dateInputToIso, maskDateInput, moneyKopecks, serviceLabel, useUiTheme } from './ui';
import { showAlert } from './ui/dialog';

type Kind = 'event' | 'camp' | 'travel' | 'lodging';
type PendingCharge = { entryId: number; kind: Kind; amountKopecks: number; dueAt?: string; requestKey: string };
const PENDING_KEY = 'event-charge-pending';
const kindLabel = (kind: unknown) => serviceLabel(kind);

export function EventBilling({ collections, accent, onChanged, role, onCommand }: { collections: Collections; accent: string; onChanged: () => Promise<void>;
  /** 0.8.5: «Отменить счёт» (charge.cancel) is offered to the administrator when both are given. */
  role?: Role; onCommand?: (type: string, payload: Record<string, unknown>, entity?: Entity) => Promise<void> }) {
  const { colors, type: textSize } = useUiTheme();
  const blockStyles = useBlockStyles();
  const isAdmin = role === 'federation_admin' && !!onCommand;
  const [cancelling, setCancelling] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const entries = (collections.eventEntries || []).filter(entry => Number.isSafeInteger(Number(entry.id)) && Number(entry.id) > 0);
  const events = collections.events || [];
  const athletes = collections.athletes || [];
  const charges = (collections.charges || []).filter(charge => charge.eventEntryId);
  const [entryId, setEntryId] = useState('');
  const [kind, setKind] = useState<Kind>('event');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [pending, setPending] = useState<PendingCharge | null>(null);
  const [loadingPending, setLoadingPending] = useState(true);
  const [ledgerError, setLedgerError] = useState(false);
  const [created, setCreated] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyLock = useRef(false);
  useEffect(() => { void getMeta(PENDING_KEY).then(raw => {
    if (raw) setPending(JSON.parse(raw) as PendingCharge);
  }).catch(e => { setLedgerError(true); setError(asText((e as Error).message)); }).finally(() => setLoadingPending(false)); }, []);
  const selectedEntry = entries.find(entry => sameId(entry.id, entryId)) || entries[0];
  const selectedEvent = events.find(event => sameId(event.id, selectedEntry?.eventId));
  const kinds: Kind[] = selectedEvent?.type === 'camp' ? ['camp', 'travel', 'lodging'] : ['event', 'travel', 'lodging'];
  const selectedKind = kinds.includes(kind) ? kind : kinds[0];
  const selectedEntryCharges = charges.filter(charge => sameId(charge.eventEntryId, selectedEntry?.id));
  const alreadyHasBaseCharge = (selectedKind === 'event' || selectedKind === 'camp') && selectedEntryCharges.some(charge => charge.kind === selectedKind && charge.status === 'open');
  const amountKopecks = parseAmountKopecks(amount);
  const dueIso = dateInputToIso(dueDate);
  const dueAt = dueIso === null ? null : dueDateEndIso(dueIso);

  function resetKey() { setCreated(false); }
  async function create() {
    if (busyLock.current || loadingPending || ledgerError || pending || !selectedEntry || amountKopecks === null || dueAt === null || alreadyHasBaseCharge || created) return;
    const charge: PendingCharge = { entryId: Number(selectedEntry.id), kind: selectedKind, amountKopecks, requestKey: Crypto.randomUUID(), ...(dueAt ? { dueAt } : {}) };
    await submit(charge, true);
  }
  async function submit(charge: PendingCharge, firstAttempt: boolean) {
    if (busyLock.current) return;
    busyLock.current = true; setBusy(true); setError('');
    let persisted = !firstAttempt;
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в приложение снова');
      if (firstAttempt) { await putMeta(PENDING_KEY, JSON.stringify(charge)); persisted = true; setPending(charge); }
      await createEventCharge(session.base, session.token, charge.entryId, charge.kind, charge.amountKopecks, charge.requestKey, charge.dueAt);
      setCreated(true);
      await deleteMeta(PENDING_KEY); setPending(null);
      try { await onChanged(); } catch { /* Server accepted the charge; a later sync can refresh the list. */ }
      showAlert('Счёт выставлен', 'Сервер сохранил счёт. Если его пока нет в списке, обновите данные чуть позже.');
    } catch (e) {
      const status = (e as Error & { status?: number }).status;
      if (!persisted) setError(asText((e as Error).message));
      else if (status && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        try { await deleteMeta(PENDING_KEY); setPending(null); setError(asText((e as Error).message)); }
        catch { setError('Не удалось сохранить результат проверки. Нажмите «Отправить ещё раз».'); }
      } else setError('Не удалось узнать, принял ли сервер счёт. Когда появится интернет, нажмите «Отправить ещё раз». Сумма сохранена на этом устройстве, второй счёт не создастся.');
    }
    finally { busyLock.current = false; setBusy(false); }
  }
  async function remind(charge: Entity) {
    if (busyLock.current) return;
    busyLock.current = true; setBusy(true); setError('');
    try {
      const session = await getSession();
      if (!session) throw new Error('Войдите в приложение снова');
      const result = (await remindEventCharge(session.base, session.token, Number(charge.id))).data;
      const sent = result.recipients?.filter(person => person.status === 'sent').length || 0;
      showAlert('Напоминание', result.balanceKopecks === 0 ? 'Счёт уже оплачен.' : sent ? `Напоминание отправлено родителям: ${sent}.` : 'Не удалось отправить сообщение.');
    } catch (e) { setError(asText((e as Error).message)); }
    finally { busyLock.current = false; setBusy(false); }
  }

  function cancelCharge(charge: Entity) {
    if (!onCommand || !role) return;
    const draft = buildChargeCancel(collections, charge, cancelReason, role);
    if (!draft.ok) { setError(draft.error); return; }
    confirmAction('Отменить счёт?', `${kindLabel(charge.kind)} · ${moneyKopecks(charge.amountKopecks)} больше не будет долгом. Причина: «${cancelReason.trim()}».`, 'Отменить счёт', () => {
      onCommand(draft.type, draft.payload, draft.entity).then(() => { setCancelling(''); setCancelReason(''); }, () => undefined);
    });
  }

  const entryLabel = (entry: Entity) => {
    const athlete = athletes.find(item => sameId(item.id, entry.athleteId));
    const event = events.find(item => sameId(item.id, entry.eventId));
    return `${entityName(athlete || { id: entry.athleteId as string })} · ${entityName(event || { id: entry.eventId as string })}`;
  };
  const cannotCreate = busy || ledgerError || amountKopecks === null || dueAt === null || alreadyHasBaseCharge || created;

  return <UiThemeProvider accent={accent}><View>
    <Section title="Счета за турниры и сборы" hint="Выставьте родителям счёт за участие, проезд или проживание. Нужен интернет.">
      {loadingPending ? <Text style={blockStyles.help}>Проверяем, не остался ли неотправленный счёт…</Text>
        : pending ? <>
          <Notice tone="warning" title="Прошлый счёт не удалось отправить" detail={`${kindLabel(pending.kind)} · ${moneyKopecks(pending.amountKopecks)}${pending.dueAt ? ` · оплатить до ${date(pending.dueAt)}` : ''}. Повторная отправка не создаст второй счёт.`} />
          <Button title="Отправить ещё раз" large disabled={busy} onPress={() => void submit(pending, false)} />
        </>
        : entries.length ? <>
          <Chips label="Чья заявка" items={entries.map(entry => ({ value: asText(entry.id), label: entryLabel(entry) }))} value={asText(selectedEntry?.id)} onChange={value => { setEntryId(value); resetKey(); }} />
          <Chips label="За что счёт" items={kinds.map(value => ({ value, label: kindLabel(value) }))} value={selectedKind} onChange={value => { setKind(value); resetKey(); }} />
          <Field label="Сумма, ₽" value={amount} onChangeText={value => { setAmount(value); resetKey(); }} keyboardType="decimal-pad" placeholder="1500" hint="Числом, например 1500 или 1500,50." />
          <Field label="Оплатить до (необязательно)" value={dueDate} onChangeText={value => { setDueDate(maskDateInput(value)); resetKey(); }} keyboardType="numeric" maxLength={10} placeholder="15.11.2026" error={dueDate.trim() && dueIso === null ? dateInputError : undefined} hint="День.месяц.год, например 15.11.2026. Если оставить пустым, срока не будет." />
          {alreadyHasBaseCharge ? <Notice tone="info" title="Такой счёт уже выставлен" detail={`По этой заявке счёт «${kindLabel(selectedKind)}» уже есть и ещё не оплачен. Второй такой же создать нельзя.`} /> : null}
          <Button title={created ? 'Счёт выставлен' : 'Выставить счёт'} large disabled={cannotCreate} onPress={() => void create()} />
          {selectedEntryCharges.length ? <>
            <Text accessibilityRole="header" style={blockStyles.help}>Счета по этой заявке</Text>
            {selectedEntryCharges.map(charge => {
              const key = asText(charge.id);
              const balance = Math.max(0, Number(charge.amountKopecks || 0) - Number(charge.paidKopecks || 0));
              const cancelled = charge.status === 'cancelled';
              // 0.8.5: the administrator cancels a wrong bill that nobody paid (charge.cancel, also offline).
              const cancelBlock = isAdmin && role ? chargeCancelBlock(collections, charge, role) : null;
              return <Card key={key}>
                <Text style={[{ color: colors.ink, fontSize: textSize.body, fontWeight: '700' }, cancelled && { color: colors.muted, textDecorationLine: 'line-through' }]}>{kindLabel(charge.kind)} · {cancelled ? moneyKopecks(charge.amountKopecks) : `осталось оплатить ${moneyKopecks(balance)}`}{charge.dueAt && !cancelled ? `, до ${date(charge.dueAt)}` : ''}</Text>
                {cancelled ? <Text style={blockStyles.help}>Счёт отменён{asText(charge.cancelReason).trim() ? `: ${asText(charge.cancelReason).trim()}` : ''}{charge.pendingSync === true ? ' · ждёт отправки' : ''}</Text> : null}
                {charge.status === 'open' && balance > 0 ? <Button title="Напомнить родителю в VK" kind="outline" disabled={busy} onPress={() => void remind(charge)} /> : null}
                {isAdmin && !cancelled && cancelling !== key ? <>
                  <Button testID={`charge-cancel-${key}`} title={charge.pendingSync === true ? 'Отменить счёт · ждёт отправки' : 'Отменить счёт'} kind="danger" disabled={busy || !!cancelBlock}
                    accessibilityHint={cancelBlock || 'Счёт перестанет быть долгом'} onPress={() => { setError(''); setCancelReason(''); setCancelling(key); }} />
                  {cancelBlock === CHARGE_PAID_TEXT ? <Text testID={`charge-cancel-blocked-${key}`} style={blockStyles.help}>Сначала отмените оплату: по счёту уже есть оплата.</Text> : null}
                </> : null}
                {isAdmin && !cancelled && cancelling === key ? <>
                  <Field testID="charge-cancel-reason" label="Почему отменяете счёт?" value={cancelReason} onChangeText={setCancelReason} placeholder="Например: выставили не тому спортсмену" multiline maxLength={1000} />
                  <Button testID="charge-cancel-submit" title="Отменить счёт" kind="danger" disabled={busy} onPress={() => cancelCharge(charge)} />
                  <Button title="Не отменять" kind="outline" onPress={() => { setError(''); setCancelling(''); }} />
                </> : null}
              </Card>;
            })}
          </> : null}
        </>
        : <Empty title="Пока нет заявок" detail="Сначала подайте заявку спортсмена на соревнование или сборы в разделе «Турниры» и обновите данные. После этого здесь можно выставить счёт." />}
      {error ? <Notice tone="error" title="Не получилось" detail={error} /> : null}
    </Section>
  </View></UiThemeProvider>;
}
