import React, { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { isFormerForCoach } from '../athletes/athleteStats';
import { buildEquipmentSale, confirmEquipmentText, ITEM_MAX } from '../equipmentSales';
import type { PaymentMethod } from '../monthlyPayments';
import { saleItemChoices } from '../prices/priceList';
import { asText, Collections, entityName, Role, sameId } from '../types';
import { Button, Chips, confirmAction, Empty, Field, id, kopecksToInput, makeStyles, moneyKopecks, Notice, Row, ScreenHeader, space, type } from '../ui';
import type { AddCommand } from './shared';

type Props = {
  /** Athlete to sell to; when omitted (from the «Оплаты» tab) the screen asks to pick one. */
  athleteId?: string | number;
  collections: Collections;
  role: Role;
  add: AddCommand;
  onBack: () => void;
};

const PAGE = 30;

/**
 * «Продажа экипировки»: dobok, belt, protection sold for cash or transfer. Works offline: the sale is saved on the
 * phone and sent as `equipment.sale`; the server records the purchase and the receipt with the seller's name.
 */
export function EquipmentSaleScreen({ athleteId, collections, role, add, onBack }: Props) {
  const s = useStyles();
  const [picked, setPicked] = useState<string | number | undefined>(athleteId);
  const [search, setSearch] = useState('');
  const [item, setItem] = useState('');
  const [quantity, setQuantity] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const athlete = picked == null ? undefined : (collections.athletes || []).find(a => sameId(a.id, picked));
  if (picked == null || !athlete) {
    const query = search.trim().toLocaleLowerCase('ru');
    const choices = (collections.athletes || []).filter(a => a.status !== 'inactive' && !isFormerForCoach(collections, a, role)
      && (!query || entityName(a).toLocaleLowerCase('ru').includes(query))).sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'));
    return <View>
      <ScreenHeader title="Продажа экипировки" purpose="Кому продали экипировку?" onBack={onBack} />
      {picked != null ? <Notice tone="warning" title="Спортсмен не найден" detail="Обновите данные или выберите спортсмена из списка." /> : null}
      <Field label="Поиск по имени" value={search} onChangeText={setSearch} placeholder="Например: Иванов" testID="equipment-athlete-search" />
      {choices.length ? choices.slice(0, PAGE).map(a => <Row key={id(a)} title={entityName(a)} rightIsAction right="Выбрать"
        accessibilityHint="Открывает запись продажи экипировки" onPress={() => { setPicked(a.id); setError(''); setDone(''); }} />)
        : <Empty title={search ? 'Никого не нашли' : 'Спортсменов пока нет'} detail={search ? 'Проверьте написание имени.' : 'Здесь появятся спортсмены ваших групп.'} />}
      {choices.length > PAGE ? <Text style={s.help}>Показаны первые {PAGE}. Уточните поиск.</Text> : null}
    </View>;
  }
  const name = entityName(athlete);
  if (isFormerForCoach(collections, athlete, role)) return <View>
    <ScreenHeader title="Продажа экипировки" purpose={name} onBack={onBack} />
    <Notice tone="warning" title="Спортсмен больше не в ваших группах" detail="Продажу записывает тренер его группы, руководитель клуба или администратор." />
  </View>;

  function submit() {
    setDone('');
    const built = buildEquipmentSale({ athleteId: athlete!.id, item, amount, method, quantity, note });
    if (!built.ok) { setError(built.error); return; }
    if (lock.current) return;
    setError('');
    confirmAction('Записать продажу?', confirmEquipmentText(built.payload, name), 'Записать', () => void send(built.payload), false);
  }
  async function send(payload: Record<string, unknown> & { item: string; amountKopecks: number }) {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      await add('equipment.sale', payload);
      setDone(`Записано: ${payload.item} — ${moneyKopecks(payload.amountKopecks)} ${method === 'transfer' ? 'переводом' : 'наличными'}. Если нет интернета, продажа отправится на сервер позже.`);
      setItem(''); setQuantity(''); setAmount(''); setNote('');
    } catch { /* add() has already told the person that saving failed. */ }
    finally { lock.current = false; setBusy(false); }
  }
  const choices = saleItemChoices(collections, athlete.id);
  const chip = choices.find(choice => choice.item === item.trim())?.value || '';
  function choose(value: string) {
    const choice = choices.find(row => row.value === value);
    if (!choice) return;
    setItem(choice.item);
    if (choice.amountKopecks !== null) setAmount(kopecksToInput(choice.amountKopecks));
    setError(''); setDone('');
  }

  return <View>
    <ScreenHeader title="Продажа экипировки" purpose={`${name}. Наличные или перевод.`} onBack={onBack} />
    {athleteId == null ? <Button title="Выбрать другого спортсмена" kind="quiet" onPress={() => { setPicked(undefined); setError(''); setDone(''); }} /> : null}
    {done ? <Notice tone="success" title="Продажа сохранена" detail={done} /> : null}
    <Chips label="Быстрый выбор" items={choices.map(({ value, label }) => ({ value, label }))} value={chip} onChange={choose} />
    <Field label="Что продали" value={item} onChangeText={text => { setItem(text); setError(''); setDone(''); }} placeholder="Например: Добок 140" maxLength={ITEM_MAX}
      hint="Можно дописать размер или цвет." testID="equipment-item-input" />
    <Field label="Количество (необязательно)" value={quantity} onChangeText={setQuantity} keyboardType="number-pad" placeholder="1" maxLength={2} testID="equipment-quantity-input" />
    <Field label="Сумма, ₽" value={amount} onChangeText={text => { setAmount(text); setError(''); setDone(''); }} keyboardType="decimal-pad" placeholder="3500" error={error || undefined} testID="equipment-amount-input" />
    <Chips label="Как оплатили" items={[{ value: 'cash' as const, label: 'Наличные', testID: 'equipment-method-cash' }, { value: 'transfer' as const, label: 'Перевод', testID: 'equipment-method-transfer' }]} value={method} onChange={setMethod} />
    <Field label="Комментарий (необязательно)" value={note} onChangeText={setNote} placeholder="Например: рост 140, синий" multiline maxLength={1000} testID="equipment-note-input" />
    <View style={{ marginTop: space.l }}>
      <Button title={busy ? 'Сохраняем…' : 'Записать продажу'} large disabled={busy} onPress={submit} accessibilityHint="Спросит подтверждение и запишет продажу" testID="equipment-save" />
      <Button title="Готово" kind="quiet" onPress={onBack} />
    </View>
    <Text style={s.help}>Продажа сохраняется с вашим именем. Экипировку оплачивают только наличными или переводом, не через сайт. {asText(role) === 'federation_admin' ? 'Ошибочную запись можно отменить в карточке спортсмена.' : 'Исправить ошибочную запись может администратор федерации.'}</Text>
  </View>;
}

const useStyles = makeStyles(({ colors }) => ({
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: space.m },
}));
