import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { OnCommand, useCommandRunner } from '../athletes/athleteUi';
import { Collections, Entity, Role, asText } from '../types';
import { Button, Chips, Field, makeStyles, Notice, Section, confirmAction, radius, touch, type } from '../ui';
import {
  CategoryForm, EMPTY_CATEGORY, buildCategoryCreate, buildCategoryDelete, buildCategoryUpdate, canEditCategories, categoryFormOf, categoryProblem, categoryTitle, eventCategories,
} from './categoryRules';

type Props = { event: Entity; collections: Collections; role: Role; accent: string; onCommand: OnCommand };
type SexChoice = 'any' | 'm' | 'f';

/**
 * «Весовые категории турнира» on the tournament card: the масоги categories per sex and age that entries pick from
 * («Заявка» → масоги). Editors of the tournament add, change and delete them, also offline (event.category.*).
 */
export function WeightCategoriesPanel({ event, collections, role, accent, onCommand }: Props) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<CategoryForm>(EMPTY_CATEGORY);
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const categories = eventCategories(collections, event.id);
  const editable = canEditCategories(role, event);
  const patch = (next: Partial<CategoryForm>) => { setError(''); setForm(current => ({ ...current, ...next })); };
  const start = (row?: Entity) => { setError(''); setEditing(row ? asText(row.id) : 'new'); setForm(row ? categoryFormOf(row) : EMPTY_CATEGORY); };
  const problem = categoryProblem(form);

  async function save() {
    const current = categories.find(row => asText(row.id) === editing);
    const draft = editing === 'new' ? buildCategoryCreate(collections, event, form, role) : current ? buildCategoryUpdate(current, event, form, role) : null;
    if (draft && await run([draft])) setEditing(null);
  }
  function remove(row: Entity) {
    const draft = buildCategoryDelete(row, event, role);
    if (!draft.ok) { setError(draft.error); return; }
    confirmAction('Удалить категорию?', `«${categoryTitle(row)}» пропадёт из списка. У спортсменов, кто её уже выбрал, весовая категория в заявке останется как была.`, 'Удалить',
      () => void run([draft]).then(done => { if (done) setEditing(null); }));
  }

  const formView = <View style={s.form}>
    <Field testID="category-weight" label="Весовая категория" value={form.weightCategory} onChangeText={weightCategory => patch({ weightCategory })} maxLength={32} placeholder="-42 кг" hint="Как в положении: -42 кг, +65 кг." />
    <Chips<SexChoice> label="Для кого" value={form.sex || 'any'} onChange={value => patch({ sex: value === 'any' ? '' : value })}
      items={[{ value: 'any', label: 'Все', testID: 'category-sex-any' }, { value: 'm', label: 'Юноши / мужчины', testID: 'category-sex-m' }, { value: 'f', label: 'Девушки / женщины', testID: 'category-sex-f' }]} />
    <View style={s.row}>
      <View style={s.half}><Field testID="category-age-from" label="Возраст от" value={form.ageFrom} onChangeText={ageFrom => patch({ ageFrom: ageFrom.replace(/\D/g, '') })} keyboardType="numeric" maxLength={2} placeholder="12" /></View>
      <View style={s.half}><Field testID="category-age-to" label="до (лет)" value={form.ageTo} onChangeText={ageTo => patch({ ageTo: ageTo.replace(/\D/g, '') })} keyboardType="numeric" maxLength={2} placeholder="13" /></View>
    </View>
    <Text style={s.help}>Возраст — по году рождения: год турнира минус год рождения. Пусто — для любого возраста.</Text>
    {error ? <Notice tone="error" title={error} /> : null}
    <Button testID="category-save" title={busy ? 'Сохраняем…' : editing === 'new' ? 'Добавить категорию' : 'Сохранить'} accent={accent} disabled={busy || !!problem} onPress={() => void save()} />
    {editing !== 'new' ? <Button testID="category-delete" title="Удалить категорию" kind="danger" disabled={busy} onPress={() => { const row = categories.find(item => asText(item.id) === editing); if (row) remove(row); }} /> : null}
    <Button title="Отмена" kind="quiet" onPress={() => setEditing(null)} />
  </View>;

  return <Section title="Весовые категории" count={categories.length || undefined} hint="Масоги: из этого списка выбирают категорию в заявке. Спортсмену показываются категории его пола и возраста."
    action={open ? 'Свернуть' : 'Показать'} onAction={() => setOpen(value => !value)}>
    {open ? <>
      {categories.length ? categories.map(row => {
        const id = asText(row.id);
        if (editing === id) return <View key={id}>{formView}</View>;
        return <Pressable key={id} testID={`category-row-${id}`} accessibilityRole={editable ? 'button' : undefined} disabled={!editable} onPress={() => start(row)} style={s.item}>
          <Text style={s.itemText}>{categoryTitle(row)}{row.pendingSync === true ? ' · ждёт отправки' : ''}</Text>
          {editable ? <Text style={s.edit}>Изменить</Text> : null}
        </Pressable>;
      }) : <Text style={s.help}>Категорий пока нет: в заявке весовая категория вписывается вручную.</Text>}
      {editing === 'new' ? formView : editable ? <Button testID="category-add" title="+ Весовая категория" kind="outline" accent={accent} onPress={() => start()} /> : null}
      {!editable ? <Text style={s.help}>{asText(event.type) !== 'competition' ? 'Категории есть только у соревнований.' : 'Категории меняет тот, кто может менять сведения о турнире.'}</Text> : null}
      {error && editing === null ? <Notice tone="error" title={error} /> : null}
    </> : null}
  </Section>;
}

const useStyles = makeStyles(({ colors }) => ({
  form: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.m, padding: 12, marginVertical: 6, backgroundColor: colors.card },
  row: { flexDirection: 'row', gap: 8 },
  half: { flex: 1 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20, marginVertical: 4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: touch, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.line },
  itemText: { flex: 1, color: colors.ink, fontSize: type.body },
  edit: { color: colors.info, fontSize: type.small, fontWeight: '700' },
}));
