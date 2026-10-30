import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { isFormerForCoach } from '../athletes/athleteStats';
import { athleteHalls, confirmPaymentText, currentPeriod, monthPayment, parseRubles, PaymentMethod, shiftPeriod, statusLabels } from '../monthlyPayments';
import { asText, Collections, entityName, Role, sameId } from '../types';
import { Button, Card, chargeAmountText, Chips, confirmAction, Field, id, kopecksToInput, makeStyles, moneyKopecks, Notice, periodLabel, ScreenHeader, space, type, useUiTheme } from '../ui';
import type { AddCommand } from './shared';

type Props = {
  athleteId: string | number;
  /** 'YYYY-MM-01'; the current month when omitted. */
  initialPeriod?: string;
  collections: Collections;
  role: Role;
  add: AddCommand;
  onBack: () => void;
};

/**
 * «Принять оплату»: cash or transfer for one month of training. Works offline: the payment is saved on the phone
 * and sent as `monthly.payment`; the server creates the month's charge (site price, family discount) if needed.
 */
export function AcceptPaymentScreen({ athleteId, initialPeriod, collections, role, add, onBack }: Props) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [period, setPeriod] = useState(initialPeriod || currentPeriod());
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [hall, setHall] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const athlete = (collections.athletes || []).find(a => sameId(a.id, athleteId));
  const payment = monthPayment(collections, athleteId, period);
  const halls = athleteHalls(collections, athleteId);
  const charge = payment.charges[0];
  // Prefill with what is left for the month (or the expected price when there is no charge yet).
  useEffect(() => { setAmount(payment.remaining ? kopecksToInput(payment.remaining) : ''); setError(''); }, [period]);
  useEffect(() => { if (halls.length === 1) setHall(id(halls[0])); }, [halls.length]);

  if (!athlete) return <View><ScreenHeader title="Принять оплату" onBack={onBack} /><Text style={s.text}>Спортсмен не найден. Обновите данные и попробуйте снова.</Text></View>;
  const name = entityName(athlete);
  if (isFormerForCoach(collections, athlete, role)) return <View>
    <ScreenHeader title="Принять оплату" purpose={name} onBack={onBack} />
    <Notice tone="warning" title="Спортсмен больше не в ваших группах" detail="Оплату принимает тренер его группы, руководитель клуба или администратор." />
  </View>;

  const paidUp = payment.status === 'paid' && payment.amount !== null;
  function submit() {
    setDone('');
    const kopecks = parseRubles(amount);
    if (kopecks === null) { setError('Укажите сумму в рублях, например 2750 или 2750,50.'); return; }
    if (payment.amount !== null && payment.remaining !== null && kopecks > payment.remaining) {
      setError(payment.remaining > 0 ? `Сумма больше остатка: осталось оплатить ${moneyKopecks(payment.remaining)}.` : `Абонемент за ${periodLabel(period)} уже оплачен.`); return;
    }
    if (halls.length > 1 && !hall) { setError('Спортсмен занимается в нескольких залах: выберите зал.'); return; }
    if (lock.current) return;
    setError('');
    confirmAction('Принять оплату?', confirmPaymentText(kopecks, method, period, name), 'Принять', () => void send(kopecks), false);
  }
  async function send(kopecks: number) {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      await add('monthly.payment', { athleteId: Number(athlete!.id), periodStart: period, amountKopecks: kopecks, method, ...(halls.length > 1 ? { pointId: Number(hall) } : {}) });
      setDone(`Записано: ${moneyKopecks(kopecks)} ${method === 'transfer' ? 'переводом' : 'наличными'} за ${periodLabel(period)}. Если нет интернета, оплата отправится на сервер позже.`);
      setAmount('');
    } catch { /* add() has already told the person that saving failed. */ }
    finally { lock.current = false; setBusy(false); }
  }

  return <View>
    <ScreenHeader title="Принять оплату" purpose={`${name}. Наличные или перевод за месяц занятий.`} onBack={onBack} />
    <View style={s.months}>
      <Button title="‹ Раньше" kind="outline" onPress={() => { setDone(''); setPeriod(shiftPeriod(period, -1)); }} style={s.monthButton} />
      <Text accessibilityRole="header" style={s.month}>{periodLabel(period, true)}</Text>
      <Button title="Позже ›" kind="outline" onPress={() => { setDone(''); setPeriod(shiftPeriod(period, 1)); }} style={s.monthButton} />
    </View>

    <Card>
      <Text style={s.status}>{statusLabels[payment.status]}{payment.pending ? ' · ждёт отправки' : ''}</Text>
      {charge ? <Text style={s.text}>Абонемент: {payment.charges.length > 1 ? moneyKopecks(payment.amount) : chargeAmountText(charge)}</Text>
        : payment.expected !== null ? <Text style={s.text}>Начисления ещё нет. Примерная цена: {payment.base && payment.discount ? `${moneyKopecks(payment.base)} · скидка ${moneyKopecks(payment.discount)} → ` : ''}{moneyKopecks(payment.expected)}. Точную сумму со скидкой посчитает сервер.</Text>
        : <Text style={s.text}>Начисления ещё нет, цена абонемента неизвестна. Сервер посчитает её при отправке.</Text>}
      <Text style={s.text}>Оплачено: {moneyKopecks(payment.paid)}{payment.websitePaid ? ` (с сайта ${moneyKopecks(payment.websitePaid)})` : ''}</Text>
      {payment.remaining !== null ? <Text style={[s.text, s.strong, { color: payment.remaining > 0 ? colors.danger : colors.success }]}>Осталось: {moneyKopecks(payment.remaining)}</Text> : null}
    </Card>

    {done ? <Notice tone="success" title="Оплата сохранена" detail={done} /> : null}
    {paidUp ? <Notice tone="info" title={`Абонемент за ${periodLabel(period)} оплачен`} detail="Чтобы принять оплату за другой месяц, выберите его кнопками выше." /> : <>
      {halls.length > 1 ? <Chips label="Зал" items={halls.map(p => ({ value: id(p), label: entityName(p) }))} value={hall} onChange={value => { setHall(value); setError(''); }} /> : null}
      <Field testID="accept-payment-amount" label="Сумма, ₽" value={amount} onChangeText={text => { setAmount(text); setError(''); setDone(''); }} keyboardType="decimal-pad" placeholder="2750" error={error || undefined} />
      <Chips label="Как оплатили" items={[{ value: 'cash' as const, label: 'Наличные', testID: 'accept-payment-method-cash' }, { value: 'transfer' as const, label: 'Перевод', testID: 'accept-payment-method-transfer' }]} value={method} onChange={setMethod} />
      <View style={{ marginTop: space.l }}>
        <Button testID="accept-payment-submit" title={busy ? 'Сохраняем…' : 'Принять оплату'} large disabled={busy} onPress={submit} accessibilityHint={`Спросит подтверждение и запишет оплату за ${periodLabel(period)}`} />
        <Button title="Готово" kind="quiet" onPress={onBack} />
      </View>
    </>}
    {asText(role) === 'coach' ? <Text style={s.help}>Запись об оплате сохраняется с вашим именем. Исправить ошибочную запись может администратор федерации.</Text> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  months: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginVertical: space.s },
  monthButton: { paddingHorizontal: 12 },
  month: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: type.title, fontWeight: '800' },
  status: { color: colors.ink, fontSize: type.lead, fontWeight: '800', marginBottom: 4 },
  text: { color: colors.ink, fontSize: type.body, lineHeight: 23, marginTop: 2 },
  strong: { fontWeight: '800' },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: space.m },
}));
