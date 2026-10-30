import React, { useState } from 'react';
import { Text, View } from 'react-native';
import type { CommandDraft } from '../athletes/athleteForm';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import { localDateKey } from '../schedule/scheduleSync';
import { Collections, Entity, Role, asText, entityName } from '../types';
import { Button, Card, Chips, confirmAction, Empty, Field, kopecksToInput, makeStyles, moneyKopecks, Notice, ScreenHeader, Section, StatusChip, type } from '../ui';
import {
  EMPTY_PRICE_ITEM, PRICE_NAME_MAX, PRICE_NOTE_MAX, PRICE_SECTION_MAX, PriceItemForm, PriceLine, SUBSCRIPTIONS_SECTION, buildClubPriceClear, buildClubPriceNotSold,
  buildClubPriceSet, buildPriceItemCreate, buildPriceItemDelete, buildPriceItemReorder, buildPriceItemUpdate,
} from './priceList';
import { linePending, orderAfterMove, priceListView } from './priceListView';

type Props = { collections: Collections; role: Role; accent: string; onCommand: OnCommand; onBack: () => void };

const NEW_ITEM = 'new';
const formOf = (item: Entity): PriceItemForm => ({
  name: asText(item.name), section: asText(item.section), amount: kopecksToInput(Number(item.amountKopecks) || 0), note: asText(item.note),
});

/**
 * 0.8.11 «Прайс» (every role): the club's prices to answer parents — subscriptions (read-only, from the hall prices),
 * then the federation's items at the club's price. Information only: nothing here bills anyone. In «Изменить» the
 * federation administrator edits the items and their order; whoever may set the club's prices sets its own price or
 * «не продаём». Every edit is a queued offline command (priceItem.* / clubPrice.*).
 */
export function PriceListScreen({ collections, role, accent, onCommand, onBack }: Props) {
  const s = useStyles();
  const [picked, setPicked] = useState('');
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [forms, setForms] = useState<Record<string, PriceItemForm>>({});
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [errorAt, setErrorAt] = useState('');
  const runner = useCommandRunner(onCommand);
  const view = priceListView(collections, role, picked, localDateKey(new Date()));
  const { clubId } = view;
  const editable = view.canEditItems || view.canEditClub;

  async function send(at: string, drafts: CommandDraft[], done?: () => void) {
    setErrorAt(at);
    if (await runner.run(drafts)) done?.();
  }
  const formFor = (item: Entity) => forms[asText(item.id)] ?? formOf(item);
  const setForm = (key: string, form: PriceItemForm) => setForms(current => ({ ...current, [key]: form }));
  const dropForm = (key: string) => setForms(current => { const { [key]: _dropped, ...rest } = current; return rest; });
  const amountKey = (item: Entity) => `${clubId}:${asText(item.id)}`;
  const dropAmount = (item: Entity) => setAmounts(current => { const { [amountKey(item)]: _dropped, ...rest } = current; return rest; });
  const failure = (at: string) => runner.error && errorAt === at ? <Notice tone="error" title="Не получилось сохранить" detail={runner.error} /> : null;

  // «Изменить» / «Готово»: unsaved drafts and their errors are dropped, so «Готово» never keeps (or later resends) them.
  function toggleEditing() {
    setEditing(!editing); setAdding(false); setForms({}); setAmounts({}); setErrorAt(''); runner.setError('');
  }
  function remove(item: Entity) {
    confirmAction('Удалить позицию?', `«${entityName(item)}» исчезнет из прайса всех клубов.`, 'Удалить',
      () => void send(asText(item.id), [buildPriceItemDelete(role, item)], () => dropForm(asText(item.id))));
  }
  function move(item: Entity, step: -1 | 1) {
    const order = orderAfterMove(view.sections, item.id, step);
    if (order) void send(asText(item.id), [buildPriceItemReorder(role, order)]);
  }

  function itemEditor(item: Entity) {
    const key = asText(item.id);
    const form = formFor(item);
    return <View style={s.editor}>
      <PriceItemFields form={form} onChange={next => setForm(key, next)} testID={`price-item-${key}`} />
      <View style={s.actions}>
        <Button testID={`price-item-save-${key}`} title="Сохранить" kind="outline" disabled={runner.busy} style={s.action}
          onPress={() => void send(key, [buildPriceItemUpdate(role, item, form)], () => dropForm(key))} />
        <Button title="Выше" kind="outline" disabled={runner.busy || !orderAfterMove(view.sections, item.id, -1)} style={s.action} onPress={() => move(item, -1)} />
        <Button title="Ниже" kind="outline" disabled={runner.busy || !orderAfterMove(view.sections, item.id, 1)} style={s.action} onPress={() => move(item, 1)} />
      </View>
      <Button testID={`price-item-delete-${key}`} title="Удалить позицию" kind="danger" disabled={runner.busy} onPress={() => remove(item)} />
      {failure(key)}
    </View>;
  }

  function clubEditor({ item, price }: PriceLine) {
    const key = amountKey(item);
    const amount = amounts[key] ?? (price.source === 'club' ? kopecksToInput(price.amountKopecks) : '');
    const at = `club:${key}`;
    return <View style={s.editor}>
      <Field testID={`club-price-${asText(item.id)}`} label="Цена клуба, ₽" value={amount} onChangeText={value => setAmounts(current => ({ ...current, [key]: value }))}
        keyboardType="decimal-pad" placeholder={kopecksToInput(Number(item.amountKopecks) || 0)} />
      <View style={s.actions}>
        <Button title="Сохранить" kind="outline" disabled={runner.busy} style={s.action}
          onPress={() => void send(at, [buildClubPriceSet(collections, role, clubId, item, amount)], () => dropAmount(item))} />
        {price.source === 'club' ? <Button title="Как у федерации" kind="outline" disabled={runner.busy} style={s.action}
          onPress={() => void send(at, [buildClubPriceClear(collections, role, clubId, item)], () => dropAmount(item))} /> : null}
      </View>
      {price.source === 'notSold'
        ? <Button title="Продаём" kind="outline" disabled={runner.busy} onPress={() => void send(at, [buildClubPriceClear(collections, role, clubId, item)])} />
        : <Button title="Не продаём" kind="quiet" disabled={runner.busy} onPress={() => void send(at, [buildClubPriceNotSold(collections, role, clubId, item)], () => dropAmount(item))} />}
      {failure(at)}
    </View>;
  }

  function line(priceLine: PriceLine) {
    const { item, price } = priceLine;
    const key = asText(item.id);
    const note = asText(item.note);
    return <Card key={key}>
      <View testID={`price-line-${key}`} style={s.line}>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{entityName(item)}{linePending(collections, clubId, item) ? ' · ждёт отправки' : ''}</Text>
          {note ? <Text style={s.small}>{note}</Text> : null}
        </View>
        <View style={s.priceBox}>
          {price.source === 'notSold' ? <StatusChip label="не продаём" tone="warning" />
            : <>
              <Text style={s.price}>{moneyKopecks(price.amountKopecks)}</Text>
              {price.source === 'federation' ? <Text style={s.small}>цена федерации</Text> : null}
            </>}
        </View>
      </View>
      {editing && view.canEditItems ? itemEditor(item) : null}
      {editing && view.canEditClub ? clubEditor(priceLine) : null}
    </Card>;
  }

  return <View>
    <ScreenHeader title="Прайс" purpose="Цены вашего клуба — чтобы точно ответить родителям" onBack={onBack}
      right={editable ? <Button testID="price-list-edit" title={editing ? 'Готово' : 'Изменить'} kind="outline" accent={accent}
        onPress={toggleEditing} /> : null} />

    {view.showPicker ? <Chips label="Клуб" value={clubId} onChange={setPicked}
      items={view.clubs.map(club => ({ value: asText(club.id), label: entityName(club), testID: `price-club-${asText(club.id)}` }))} /> : null}

    {editing && view.canEditItems
      ? adding ? <Card>
        <PriceItemFields form={forms[NEW_ITEM] ?? EMPTY_PRICE_ITEM} onChange={next => setForm(NEW_ITEM, next)} testID="price-new" />
        <Button testID="price-new-save" title="Сохранить" disabled={runner.busy}
          onPress={() => void send(NEW_ITEM, [buildPriceItemCreate(role, forms[NEW_ITEM] ?? EMPTY_PRICE_ITEM)], () => { dropForm(NEW_ITEM); setAdding(false); })} />
        <Button title="Отмена" kind="quiet" onPress={() => { dropForm(NEW_ITEM); setAdding(false); runner.setError(''); }} />
        {failure(NEW_ITEM)}
      </Card> : <Button testID="price-new-open" title="+ Позиция" kind="outline" accent={accent} onPress={() => setAdding(true)} />
      : null}

    {view.empty ? <Empty title="Прайс пока пуст"
      detail={view.canEditItems ? 'Добавьте позиции: добок, экипировка, турнирные взносы.' : 'Администратор федерации ещё не заполнил прайс.'} /> : null}

    {view.subscriptions.length ? <Section title={SUBSCRIPTIONS_SECTION}>
      {view.subscriptions.map(sub => <Card key={sub.key}>
        <View style={s.line}>
          <View style={{ flex: 1 }}>
            <Text style={s.name}>{sub.title}</Text>
            {sub.hall ? <Text style={s.small}>{sub.hall}</Text> : null}
          </View>
          <Text style={s.price}>{moneyKopecks(sub.amountKopecks)}</Text>
        </View>
      </Card>)}
      <Text style={s.small}>Цены абонементов задаются в настройках залов; здесь — для справки.</Text>
    </Section> : null}

    {view.sections.map(section => <Section key={section.title} title={section.title}>{section.lines.map(line)}</Section>)}

    <Text style={s.help}>Прайс — только справка: оплату здесь не принимают.</Text>
  </View>;
}

function PriceItemFields({ form, onChange, testID }: { form: PriceItemForm; onChange: (form: PriceItemForm) => void; testID: string }) {
  return <>
    <Field testID={`${testID}-name`} label="Название" value={form.name} onChangeText={name => onChange({ ...form, name })} maxLength={PRICE_NAME_MAX} />
    <Field testID={`${testID}-section`} label="Раздел" value={form.section} onChangeText={section => onChange({ ...form, section })} maxLength={PRICE_SECTION_MAX}
      hint="Например: Форма и экипировка, Турниры, Прочее" />
    <Field testID={`${testID}-amount`} label="Цена федерации, ₽" value={form.amount} onChangeText={amount => onChange({ ...form, amount })} keyboardType="decimal-pad" />
    <Field testID={`${testID}-note`} label="Примечание" value={form.note} onChangeText={note => onChange({ ...form, note })} maxLength={PRICE_NOTE_MAX}
      hint="Например: размеры 110–190" />
  </>;
}

const useStyles = makeStyles(({ colors }) => ({
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  name: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  small: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 2 },
  priceBox: { alignItems: 'flex-end' },
  price: { color: colors.ink, fontSize: type.body, fontWeight: '800' },
  editor: { marginTop: 10, paddingTop: 6, borderTopWidth: 1, borderColor: colors.line },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  action: { flexGrow: 1 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginTop: 16 },
}));
