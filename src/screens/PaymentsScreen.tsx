import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { EventBilling } from '../EventBilling';
import { equipmentTotals, isEquipmentCharge } from '../equipmentSales';
import { featureOn } from '../license';
import { plural } from '../orgRules';
import { useNavigation } from '../navigation';
import type { AppData } from '../sync';
import { asText, Entity, entityName, sameId } from '../types';
import { WebsitePayments } from '../WebsitePaymentsPanel';
import { formatReceiptAmount, receiptAmount, reviewReceipts } from '../websitePayments';
import { Button, Chips, chargeAmountText, chargeDiscount, chargeLabel, date, Empty, Field, id, kopecksToInput, makeStyles, moneyKopecks, radius, Row, ScreenHeader, Section, space, type, useUiTheme } from '../ui';
import { MonthlyPaymentsPanel } from './MonthlyPaymentsPanel';
import type { AddCommand, OpenForm } from './shared';

type Segment = 'monthly' | 'bills' | 'equipment' | 'site';
type BillFilter = 'all' | 'due' | 'review' | 'paid';
const settleableKinds = ['event', 'camp', 'travel', 'lodging', 'monthly_subscription', 'annual_membership', 'single_group_lesson', 'individual_lesson'];

function receiptValue(row: Entity): string {
  const amount = receiptAmount(row);
  return amount === null ? 'сумма неизвестна' : formatReceiptAmount(amount);
}

/** «Оплаты»: outstanding bills, accepting cash/transfer for event bills, creating event bills, website payments. */
export function PaymentsScreen({ data, add, openForm, onChanged }: { data: AppData; add?: AddCommand; openForm: OpenForm; onChanged: () => Promise<void> }) {
  const s = useStyles();
  const { accent } = useUiTheme();
  const collections = data.collections;
  const athletes = collections.athletes || [];
  const nav = useNavigation();
  // Equipment is paid on the spot (cash/transfer): it is never a bill or a debt and has its own block below.
  // Cancelled bills are neither a debt nor payable (the server refuses to settle them).
  const charges = (collections.charges || []).filter(c => !isEquipmentCharge(c) && c.status !== 'cancelled');
  const leader = data.staff.role === 'club_leader' || data.staff.role === 'federation_admin';
  const equipment = leader ? equipmentTotals(collections) : null;
  const outstanding = charges.filter(c => !c.reconciliationRequired).reduce((n, c) => n + Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0)), 0);
  const toCheck = charges.filter(c => c.reconciliationRequired).length;
  // 0.8.5: one long feed became four segments; «Абонементы» is what staff open the tab for most often.
  const [segment, setSegment] = useState<Segment>('monthly');
  const [reviewId, setReviewId] = useState('');
  const [billSearch, setBillSearch] = useState('');
  const [billFilter, setBillFilter] = useState<BillFilter>('all');
  const filteredCharges = useMemo(() => {
    const query = billSearch.trim().toLocaleLowerCase('ru');
    return charges.filter(c => {
      const due = Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0));
      const flagged = c.reconciliationRequired === true;
      if (billFilter === 'due' && (due <= 0 || flagged)) return false;
      if (billFilter === 'review' && !flagged) return false;
      if (billFilter === 'paid' && (due > 0 || flagged)) return false;
      if (!query) return true;
      const athlete = athletes.find(a => sameId(a.id, c.athleteId));
      const hay = `${athlete ? entityName(athlete) : ''} ${chargeLabel(c)}`.toLocaleLowerCase('ru');
      return hay.includes(query);
    });
  }, [charges, athletes, billSearch, billFilter]);
  const filteredDue = useMemo(
    () => filteredCharges.filter(c => !c.reconciliationRequired).reduce((n, c) => n + Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0)), 0),
    [filteredCharges],
  );
  const online = featureOn(data.license, 'onlinePayments');
  const segments: Array<{ value: Segment; label: string; testID: string }> = [
    { value: 'monthly', label: 'Абонементы', testID: 'payments-segment-monthly' }, { value: 'bills', label: 'Счета', testID: 'payments-segment-bills' },
    { value: 'equipment', label: 'Экипировка', testID: 'payments-segment-equipment' },
    ...(online ? [{ value: 'site' as const, label: 'Сайт', testID: 'payments-segment-site' }] : []),
  ];
  const shown: Segment = segment === 'site' && !online ? 'monthly' : segment;

  return <View>
    <ScreenHeader title="Оплаты" purpose="Кто сколько должен и что уже оплачено." />
    <View style={s.summary}>
      <Text style={s.summaryLabel}>Выставленные счета к оплате</Text>
      <Text style={s.summaryAmount}>{moneyKopecks(outstanding)}</Text>
      <Text style={s.summaryHint}>{toCheck ? `В сумму не вошли счета для сверки: ${toCheck} ${plural(toCheck, ['счёт', 'счёта', 'счетов'])}.` : 'Только выставленные неоплаченные счета (без прогнозов).'}</Text>
      <View style={s.quickActions}>
        <Button testID="payments-debt-reminders" title="Напомнить в VK" kind="outline" icon="send" onPress={() => nav.navigate({ name: 'debtReminders' })} style={{ flex: 1 }} />
        <Button testID="payments-reports" title="Отчёт в Excel" kind="outline" icon="report" onPress={() => nav.navigate({ name: 'reports' })} style={{ flex: 1 }} />
      </View>
    </View>

    <Chips items={segments} value={shown} onChange={setSegment} wrap />

    {shown === 'monthly' ? <MonthlyPaymentsPanel collections={collections} /> : null}

    {shown === 'equipment' ? <Section title="Экипировка" hint="Добок, пояс, защита: только наличные или перевод.">
      <Button title="Продажа экипировки" kind="outline" onPress={() => nav.navigate({ name: 'equipmentSale' })} accessibilityHint="Выбор спортсмена и запись продажи" testID="equipment-sale-open-tab" />
      {equipment ? <View style={s.totals}>
        <Text style={s.totalsLine}>Сегодня: наличные {moneyKopecks(equipment.today.cash)} · перевод {moneyKopecks(equipment.today.transfer)}</Text>
        <Text style={s.totalsLine}>За месяц: наличные {moneyKopecks(equipment.month.cash)} · перевод {moneyKopecks(equipment.month.transfer)}</Text>
        <Text style={s.summaryHint}>{equipment.count ? `Продаж в этом месяце: ${equipment.count}. Отменённые не учитываются.` : 'В этом месяце продаж ещё не было.'}</Text>
      </View> : null}
    </Section> : null}

    {shown === 'bills' ? <><Section title="Счета" count={filteredCharges.length || undefined}>
      {charges.length ? <>
        <Chips
          items={[
            { value: 'all', label: `Все (${charges.length})` },
            { value: 'due', label: 'К оплате' },
            ...(toCheck ? [{ value: 'review' as const, label: `На сверку (${toCheck})` }] : []),
            { value: 'paid', label: 'Оплачено' },
          ]}
          value={billFilter}
          onChange={setBillFilter}
          wrap
        />
        <Field label="Поиск по фамилии или назначению" value={billSearch} onChangeText={setBillSearch} placeholder="Например: Иванов или турнир" />
        {(billSearch.trim() || billFilter !== 'all') ? <Text style={s.summaryHint}>Показано: {filteredCharges.length} · к оплате: {moneyKopecks(filteredDue)}</Text> : null}
      </> : null}
      {filteredCharges.length ? filteredCharges.map(c => {
        const athlete = athletes.find(a => sameId(a.id, c.athleteId));
        const due = Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0));
        const settleable = c.status === 'open' && due > 0 && settleableKinds.includes(asText(c.kind)) && Number.isSafeInteger(Number(c.id)) && Number(c.id) > 0;
        const flagged = c.reconciliationRequired === true;
        const expanded = flagged && reviewId === id(c);
        const recordPayment = () => openForm('settlement', { settlementCharge: id(c), settlementAmount: flagged ? '' : kopecksToInput(due) });
        const settlements = expanded ? (collections.settlements || []).filter(row => sameId(row.chargeId, c.id)) : [];
        const receipts = expanded ? (collections.paymentReceipts || []).filter(row => sameId(row.chargeId, c.id)) : [];
        const candidates = expanded ? reviewReceipts(collections.paymentReceipts || []).filter(row => c.athleteId != null && sameId(row.athleteId, c.athleteId) && row.chargeId == null && !row.periodStart) : [];
        return <View key={id(c)}><Row
          title={athlete ? `${entityName(athlete)} · ${chargeLabel(c)}` : chargeLabel(c)}
          subtitle={[chargeDiscount(c) ? chargeAmountText(c) : '', c.dueAt ? `оплатить до ${date(c.dueAt)}` : '', c.reconciliationRequired ? 'старый платёж, нужно сверить' : ''].filter(Boolean).join(', ')}
          right={flagged ? (expanded ? 'Свернуть' : 'Сверить') : due === 0 ? 'Оплачено' : moneyKopecks(due)}
          rightTone={flagged ? 'warning' : due === 0 ? 'success' : undefined}
          rightIsAction={flagged || settleable} expanded={flagged ? expanded : undefined}
          accessibilityHint={flagged ? 'Показать или скрыть сведения для сверки счёта' : settleable ? 'Открывает приём оплаты' : undefined}
          onPress={flagged ? () => setReviewId(expanded ? '' : id(c)) : settleable ? recordPayment : undefined} />
          {expanded ? <View style={s.review}>
            <Text accessibilityRole="header" style={s.reviewHeading}>Сверка счёта</Text>
            <Text style={s.summaryHint}>У спортсмена есть оплата с сайта без указанного счёта и периода. Проверьте квитанцию перед приёмом денег.</Text>
            <Text style={s.totalsLine}>Начислено {moneyKopecks(c.amountKopecks)} · учтено по счёту {moneyKopecks(c.paidKopecks)}</Text>
            <Text style={s.reviewHeading}>Записи по этому счёту</Text>
            {settlements.map(row => <Text key={id(row)} style={s.summaryHint}>{[date(row.createdAt), moneyKopecks(row.amountKopecks), row.method === 'cash' ? 'наличные' : row.method === 'transfer' ? 'перевод' : '', row.voided ? 'отменено' : '', row.pendingSync ? 'ждёт отправки' : ''].filter(Boolean).join(' · ')}</Text>)}
            {receipts.map(row => <Text key={id(row)} style={s.summaryHint}>{[date(row.paidAt), receiptValue(row), 'оплата с сайта'].filter(Boolean).join(' · ')}</Text>)}
            {!settlements.length && !receipts.length ? <Text style={s.summaryHint}>В приложении нет отдельных записей по этому счёту.</Text> : null}
            <Text style={s.reviewHeading}>Платежи без счёта и периода</Text>
            {candidates.length ? candidates.map(row => <Text key={id(row)} style={s.summaryHint}>{date(row.paidAt) || 'Дата неизвестна'} · {receiptValue(row)}</Text>)
              : <Text style={s.summaryHint}>Подробности платежа в загруженных данных отсутствуют.</Text>}
            {settleable ? <Button title="Записать новый платёж" kind="outline" accessibilityHint="Открывает форму для суммы, которую вы сейчас приняли" onPress={recordPayment} /> : null}
          </View> : null}
        </View>;
      }) : <Empty title={charges.length ? 'Подходящих счетов нет' : 'Счетов пока нет'} detail={charges.length ? 'Попробуйте изменить фильтр или очистить поиск.' : 'Счета появятся здесь после обновления данных. Счёт за турнир или сборы можно выставить ниже.'} />}
    </Section>

    <View style={s.block}><EventBilling collections={collections} accent={accent} onChanged={onChanged} role={data.staff.role} onCommand={add} /></View></> : null}
    {/* 0.8.0: website payments and their reconciliation are a feature of the individual tariff. */}
    {shown === 'site' ? <View style={s.block}><WebsitePayments collections={collections} role={data.staff.role} accent={accent} onCommand={add ? (type, payload) => add(type, payload) : undefined} /></View> : null}
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  summary: { backgroundColor: colors.card, borderRadius: radius.l, borderWidth: 1, borderColor: colors.line, padding: space.xl, marginTop: space.m },
  summaryLabel: { color: colors.muted, fontSize: type.body, fontWeight: '700' },
  summaryAmount: { color: colors.ink, fontSize: 34, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] },
  summaryHint: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 4 },
  quickActions: { flexDirection: 'row', gap: space.s, marginTop: space.m },
  block: { marginTop: space.l },
  review: { padding: space.m, borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, backgroundColor: colors.card },
  reviewHeading: { color: colors.ink, fontSize: type.body, fontWeight: '700', marginTop: space.s },
  totals: { marginTop: space.s },
  totalsLine: { color: colors.ink, fontSize: type.body, lineHeight: 23, fontVariant: ['tabular-nums'] },
}));
