import React, { useMemo, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { foregroundOn } from './theme';
import { Collections, Entity, Role, asText, entityName, sameId } from './types';
import { Button, Chips, makeStyles, Notice, moneyKopecks, periodLabel, radius, serviceLabel, touch, type, useUiTheme } from './ui';
import { shiftPaymentMonth, receiptAmount } from './websitePayments';
import { ASSIGN_SERVICES, AssignRow, AssignService, MAX_ASSIGN_ROWS, buildReceiptAssign, defaultAssignRows, familyAthletes, rowsTotal, searchAthletes } from './receiptAssign';

type Props = {
  receipt: Entity; collections: Collections; role: Role; accent: string;
  onCommand: (type: string, payload: Record<string, unknown>) => Promise<void>;
  onDone: () => void;
};

/**
 * «Записать как…» for one website receipt: rows «спортсмен · месяц · услуга · сумма» that add up to the receipt
 * (several months or several children of one payment). Saved on the phone (receipt.assign), sent with the next sync.
 */
export function ReceiptAssignForm({ receipt, collections, role, accent, onCommand, onDone }: Props) {
  const { colors } = useUiTheme();
  const s = useStyles();
  const [rows, setRows] = useState<AssignRow[]>(() => defaultAssignRows(receipt));
  const [searches, setSearches] = useState<string[]>(() => rows.map(() => ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const total = receiptAmount(receipt);
  const typed = rowsTotal(rows);
  const family = useMemo(() => familyAthletes(collections, receipt.athleteId), [collections, receipt.athleteId]);
  const patch = (index: number, next: Partial<AssignRow>) => { setError(''); setRows(current => current.map((row, i) => i === index ? { ...row, ...next } : row)); };
  const nameOf = (athleteId: string) => { const athlete = (collections.athletes || []).find(row => sameId(row.id, athleteId)); return athlete ? entityName(athlete) : `Спортсмен № ${athleteId}`; };

  function addRow() {
    const last = rows[rows.length - 1];
    const rest = total !== null && typed !== null ? Math.max(0, total - typed) : 0;
    setRows(current => [...current, { athleteId: last?.athleteId || '', month: last?.month ? shiftPaymentMonth(last.month, 1) : '', serviceCode: last?.serviceCode || 'monthly_subscription',
      amount: rest ? (rest / 100).toFixed(rest % 100 ? 2 : 0).replace('.', ',') : '' }]);
    setSearches(current => [...current, '']);
  }
  async function save() {
    if (lock.current) return;
    const draft = buildReceiptAssign(collections, receipt, rows, role);
    if (!draft.ok) { setError(draft.error); return; }
    lock.current = true; setBusy(true);
    try { await onCommand(draft.type, draft.payload); onDone(); }
    catch (e) { setError(asText((e as Error).message)); } finally { lock.current = false; setBusy(false); }
  }

  const chip = (key: string, label: string, chosen: boolean, onPress: () => void, testID?: string) => <Pressable key={key} testID={testID} accessibilityRole="radio"
    accessibilityState={{ checked: chosen }} onPress={onPress} style={[s.chip, chosen && { backgroundColor: accent, borderColor: accent }]}>
    <Text style={[s.chipText, chosen && { color: foregroundOn(accent) }]}>{label}</Text>
  </Pressable>;

  return <View testID="receipt-assign" style={s.box}>
    <Text style={s.title}>Записать как…</Text>
    <Text style={s.help}>Укажите, за кого, за какой месяц и за что этот платёж. Если он за несколько месяцев или детей — добавьте строки, суммы должны сложиться в {total === null ? 'сумму платежа' : moneyKopecks(total)}.</Text>
    {rows.map((row, index) => {
      const found = searchAthletes(collections, searches[index] || '');
      const suggested = [...family, ...found].filter((athlete, i, list) => list.findIndex(other => sameId(other.id, athlete.id)) === i);
      return <View key={index} testID={`receipt-row-${index}`} style={s.row}>
        <View style={s.rowHead}>
          <Text style={s.rowTitle}>{rows.length > 1 ? `Строка ${index + 1}` : 'Платёж'}</Text>
          {rows.length > 1 ? <Pressable accessibilityRole="button" onPress={() => { setRows(current => current.filter((_, i) => i !== index)); setSearches(current => current.filter((_, i) => i !== index)); }}>
            <Text style={s.remove}>Убрать</Text></Pressable> : null}
        </View>
        <Text style={s.label}>Спортсмен: <Text style={s.value}>{row.athleteId ? nameOf(row.athleteId) : 'не выбран'}</Text></Text>
        <TextInput testID={`receipt-row-${index}-search`} accessibilityLabel="Найти спортсмена" placeholder="Найти: фамилия или имя" placeholderTextColor={colors.faint}
          value={searches[index] || ''} onChangeText={text => setSearches(current => current.map((value, i) => i === index ? text : value))} style={s.input} />
        <View style={s.wrap}>{suggested.map(athlete => chip(asText(athlete.id), entityName(athlete), sameId(athlete.id, row.athleteId), () => patch(index, { athleteId: asText(athlete.id) }), `receipt-row-${index}-athlete-${asText(athlete.id)}`))}</View>
        <View style={s.month}>
          <Button title="‹" kind="outline" accent={accent} accessibilityLabel="Предыдущий месяц" onPress={() => patch(index, { month: shiftPaymentMonth(row.month || new Date().toISOString().slice(0, 7), -1) })} style={s.step} />
          <Text testID={`receipt-row-${index}-month`} style={s.monthName}>{row.month ? periodLabel(row.month, true) : 'Месяц не выбран'}</Text>
          <Button title="›" kind="outline" accent={accent} accessibilityLabel="Следующий месяц" onPress={() => patch(index, { month: shiftPaymentMonth(row.month || new Date().toISOString().slice(0, 7), 1) })} style={s.step} />
        </View>
        <Chips<AssignService> value={row.serviceCode} onChange={serviceCode => patch(index, { serviceCode })}
          items={ASSIGN_SERVICES.map(code => ({ value: code, label: serviceLabel(code), testID: `receipt-row-${index}-service-${code}` }))} />
        <Text style={s.label}>Сумма, ₽</Text>
        <TextInput testID={`receipt-row-${index}-amount`} accessibilityLabel="Сумма строки в рублях" keyboardType="decimal-pad" value={row.amount}
          onChangeText={amount => patch(index, { amount })} placeholder="3500" placeholderTextColor={colors.faint} style={s.input} />
      </View>;
    })}
    {rows.length < MAX_ASSIGN_ROWS ? <Button testID="receipt-add-row" title="+ Ещё строка (месяц или ребёнок)" kind="quiet" accent={accent} onPress={addRow} /> : null}
    <Text testID="receipt-assign-total" style={[s.help, typed !== null && total !== null && typed === total ? s.ok : null]}>
      Распределено {typed === null ? '—' : moneyKopecks(typed)} из {total === null ? '—' : moneyKopecks(total)}
    </Text>
    {error ? <Notice tone="error" title="Не получилось записать" detail={error} /> : null}
    <Button testID="receipt-assign-save" title={busy ? 'Сохраняем…' : 'Записать'} accent={accent} disabled={busy} onPress={() => void save()} />
    <Button title="Отмена" kind="quiet" accent={accent} onPress={onDone} />
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  box: { borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.m, padding: 12, marginVertical: 6, marginLeft: 12, backgroundColor: colors.card },
  title: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 4 },
  ok: { color: colors.success, fontWeight: '700' },
  row: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8, paddingTop: 8 },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowTitle: { color: colors.ink, fontSize: type.small, fontWeight: '800' },
  remove: { color: colors.danger, fontSize: type.small, fontWeight: '700', padding: 6 },
  label: { color: colors.muted, fontSize: type.small, marginTop: 6 },
  value: { color: colors.ink, fontWeight: '700' },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch, paddingHorizontal: 12, color: colors.ink, fontSize: type.body, marginTop: 4 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { minHeight: touch - 6, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.pill, paddingHorizontal: 12, backgroundColor: colors.card },
  chipText: { color: colors.ink, fontSize: type.small, fontWeight: '600' },
  month: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  monthName: { flex: 1, textAlign: 'center', color: colors.ink, fontSize: type.body, fontWeight: '800' },
  step: { marginVertical: 0, minWidth: 56 },
}));
