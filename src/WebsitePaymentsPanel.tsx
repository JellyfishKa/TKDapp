import React, { useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';
import { formatReceiptAmount, localPaymentMonth, receiptAmount, receiptPeriod, reviewReceipts, shiftPaymentMonth, sumReceiptAmounts, websitePaymentRows } from './websitePayments';
import { Button, Card, Empty, makeStyles, Notice, Row, Section, UiThemeProvider, chargeLabel, confirmAction, date, dateTime, periodLabel, radius, serviceLabel, touch, type, useUiTheme } from './ui';
import { ReceiptAssignForm } from './ReceiptAssignForm';
import { buildReceiptUnassign, canAssignReceipt, canUnassignReceipt } from './receiptAssign';

type Props = { collections: Collections; role: Role; accent: string;
  /** 0.8.x «Записать как…» / «Отменить запись»: queues receipt.assign / receipt.unassign (without it the panel is read-only). */
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void> };

export function WebsitePayments({ collections, role, accent, onCommand }: Props) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [assigning, setAssigning] = useState(''); const [actionError, setActionError] = useState<{ id: string; text: string } | null>(null);
  const [month, setMonth] = useState(() => localPaymentMonth()); const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string[]>([]); const admin = role === 'federation_admin';
  const receipts = collections.paymentReceipts || []; const athletes = collections.athletes || [];
  const query = search.trim().toLocaleLowerCase('ru');
  const rows = useMemo(() => websitePaymentRows(athletes, receipts, month, query), [athletes, receipts, month, query]);
  const review = useMemo(() => admin ? reviewReceipts(receipts).filter(row => {
    if (!query) return true;
    const athlete = athletes.find(a => sameId(a.id, row.athleteId));
    return athlete ? entityName(athlete).toLocaleLowerCase('ru').includes(query) : false;
  }) : [], [admin, receipts, athletes, query]);
  function detail(receipt: Entity) {
    const amount = receiptAmount(receipt); const period = receiptPeriod(receipt);
    const linked = receipt.chargeId != null ? (collections.charges || []).find(charge => sameId(charge.id, receipt.chargeId)) : undefined;
    return <Card key={asText(receipt.id)} style={s.receipt}>
      <Text style={s.name}>{amount === null ? 'Сумма не определена, нужна проверка' : formatReceiptAmount(amount)} · {asText(receipt.serviceCode) ? serviceLabel(receipt.serviceCode) : 'Услуга не указана'}</Text>
      <Text style={s.help}>Оплата за период: {period ? periodLabel(period) : 'не указан'}. Деньги поступили: {date(receipt.paidAt) || 'не указана'}.</Text>
      <Text style={s.help}>{receipt.chargeId != null ? (linked ? `Счёт: ${chargeLabel(linked, receipt.serviceCode, period)}` : 'Связано со счётом') : 'Не привязан к конкретному счёту'}{receipt.reconciliationRequired ? ' · нужно проверить' : ''}{receipt.source === 'legacy' ? ' · старый платёж с сайта' : ''}</Text>
      {receipt.assignmentId != null && receipt.assignmentId !== '' ? <Text testID={`receipt-assigned-${asText(receipt.id)}`} style={s.help}>
        {receipt.pendingSync === true ? (receipt.unassignPending === true ? 'Запись отменяется · ждёт отправки' : 'Записано в приложении · ждёт отправки')
          : `Записано в приложении${asText(receipt.assignedByName) ? `: ${asText(receipt.assignedByName)}` : ''}${receipt.assignedAt ? `, ${dateTime(receipt.assignedAt)}` : ''}`}</Text> : null}
      {onCommand && assigning === asText(receipt.id) ? <ReceiptAssignForm receipt={receipt} collections={collections} role={role} accent={accent} onCommand={onCommand} onDone={() => setAssigning('')} />
        : onCommand && canAssignReceipt(role, receipt) ? <Button testID={`receipt-assign-${asText(receipt.id)}`} title="Записать как…" kind="quiet" accent={accent} onPress={() => { setActionError(null); setAssigning(asText(receipt.id)); }} /> : null}
      {onCommand && canUnassignReceipt(role, receipt) ? <Button testID={`receipt-unassign-${asText(receipt.id)}`} title="Отменить запись" kind="quiet" accent={accent}
        onPress={() => confirmAction('Отменить запись платежа?', 'Платёж вернётся к тому виду, как пришёл с сайта. Все строки этой записи пропадут.', 'Отменить запись', () => {
          const draft = buildReceiptUnassign(receipt, role);
          if (!draft.ok) { setActionError({ id: asText(receipt.id), text: draft.error }); return; }
          void onCommand(draft.type, draft.payload).catch(e => setActionError({ id: asText(receipt.id), text: asText((e as Error).message) }));
        })} /> : null}
      {actionError?.id === asText(receipt.id) ? <Notice tone="error" title={actionError.text} /> : null}
    </Card>;
  }
  return <UiThemeProvider accent={accent}><Section title="Оплаты с сайта" hint="Платежи, которые родители внесли на сайте федерации. Месяц определяется по тому, за какой период оплачена услуга, а не по дате платежа.">
    <Text style={s.help}>Здесь показаны только поступившие деньги. Долг и остаток по счетам здесь не считаются.</Text>
    <Text style={s.help}>{admin ? 'Вы видите все платежи с сайта. Платёж, не привязанный к счёту, сам по себе счёт не закрывает.' : 'Показаны платежи только по тем счетам, которые вам доступны. Остальные видит администратор.'}</Text>
    <View style={s.month}>
      <Button title="‹ Раньше" kind="outline" accent={accent} accessibilityHint="Предыдущий месяц" onPress={() => setMonth(shiftPaymentMonth(month, -1))} style={s.step} />
      <Text accessibilityLabel={`Выбранный месяц: ${periodLabel(month, true)}`} style={s.monthName}>{periodLabel(month, true)}</Text>
      <Button title="Позже ›" kind="outline" accent={accent} accessibilityHint="Следующий месяц" onPress={() => setMonth(shiftPaymentMonth(month, 1))} style={s.step} />
    </View>
    <TextInput accessibilityLabel="Поиск спортсмена в платежах сайта" value={search} onChangeText={setSearch} placeholder="Найти спортсмена: фамилия или имя" placeholderTextColor={colors.faint} style={s.input} />
    {!query ? <Text style={s.help}>Показаны только спортсмены, у которых есть оплата за этот месяц. Через поиск можно найти любого.</Text> : null}
    {rows.map(({ athlete, receipts: items }) => {
      const id = asText(athlete.id); const expanded = open.includes(id); const amount = sumReceiptAmounts(items);
      return <View key={id}>
        <Row title={entityName(athlete)} onPress={items.length ? () => setOpen(current => expanded ? current.filter(value => value !== id) : [...current, id]) : undefined}
          accessibilityHint={items.length ? (expanded ? 'Скрыть платежи' : 'Показать платежи') : undefined}
          subtitle={!items.length ? 'За этот месяц оплаты нет' : amount === null ? 'Оплата есть, сумму нужно проверить' : `Оплачено на сайте: ${formatReceiptAmount(amount)}`} />
        {expanded ? items.map(detail) : null}
      </View>;
    })}
    {!rows.length ? (query ? <Empty title="Спортсмены не найдены" detail="Проверьте, как написано имя в поиске." /> : <Empty title="За этот месяц оплат с сайта нет" detail="Выберите другой месяц или найдите спортсмена через поиск." />) : null}
    {admin ? <>
      <Text accessibilityRole="header" style={s.subtitle}>Платежи, которые нужно проверить</Text>
      <Text style={s.help}>Здесь платежи, у которых неясно, чей он или за какой месяц. Они не зависят от выбранного месяца: спортсмена и месяц по дате оплаты мы не угадываем.</Text>
      {review.length ? review.map(receipt => { const athlete = athletes.find(a => sameId(a.id, receipt.athleteId)); return <View key={asText(receipt.id)}><Text style={s.name}>{athlete ? entityName(athlete) : receipt.athleteId == null ? 'Спортсмен не определён' : 'Спортсмен недоступен'}</Text>{detail(receipt)}</View>; }) : <Notice tone="success" title="Проверять нечего" detail="Все платежи с сайта привязаны к спортсменам и периодам." />}
    </> : null}
  </Section></UiThemeProvider>;
}
const useStyles = makeStyles(({ colors }) => ({
  name: { color: colors.ink, fontSize: type.body, fontWeight: '700' },
  subtitle: { color: colors.ink, fontSize: type.lead, fontWeight: '800', marginTop: 24 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 5 },
  month: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginVertical: 12 },
  monthName: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  step: { marginVertical: 0, minWidth: 104 },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, color: colors.ink, fontSize: type.body, marginBottom: 8 },
  receipt: { backgroundColor: colors.page, marginVertical: 4, marginLeft: 12 },
}));
