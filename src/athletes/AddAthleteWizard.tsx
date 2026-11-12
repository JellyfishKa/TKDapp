import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { BackHandler } from '../backHandler';
import { Collections, Role, asText, entityName, sameId } from '../types';
import { live } from '../archive';
import { FamilyChoice, buildIntakeCommand, emailError, nameError, parseBirthDate, phoneError } from './athleteForm';
import { canEditAthletes, familyParentsText, familyTitle, groupCoaches, groupsOfPoint, pointsOfClub, searchFamilies } from './athleteStats';
import { ScreenHeader, maskDateInput, useUiTheme } from '../ui';
import { Btn, Chip, Field, OnCommand, useUi, useCommandRunner } from './athleteUi';

export type AddAthleteWizardProps = {
  collections: Collections; role: Role; accent: string; onCommand: OnCommand;
  /** Called after the user taps «Готово» on the success step. */
  onDone: () => void; onCancel: () => void;
  initialPointId?: string; initialGroupId?: string;
};
type Step = 'club' | 'point' | 'group' | 'athlete' | 'family' | 'done';
const order: Step[] = ['club', 'point', 'group', 'athlete', 'family'];
const titles: Record<Step, string> = { club: 'Клуб', point: 'Зал', group: 'Группа', athlete: 'Спортсмен', family: 'Семья', done: 'Готово' };

/** Club → Hall → Group (optional) → athlete → family; emits athlete.create or family.create. */
export function AddAthleteWizard({ collections, role, accent, onCommand, onDone, onCancel, initialPointId, initialGroupId }: AddAthleteWizardProps) {
  const { colors } = useUiTheme();
  const ui = useUi();
  const clubs = live(collections.clubs); const points = live(collections.points);
  const initialPoint = points.find(p => sameId(p.id, initialPointId));
  const singleClub = clubs.length <= 1;
  const [clubId, setClub] = useState(() => asText(initialPoint?.clubId ?? (clubs.length === 1 ? clubs[0].id : '')));
  const [pointId, setPoint] = useState(asText(initialPoint?.id ?? ''));
  const [groupId, setGroup] = useState(initialPoint && initialGroupId ? initialGroupId : '');
  const [step, setStep] = useState<Step>(initialPoint ? 'group' : singleClub ? 'point' : 'club');
  const [fullName, setName] = useState(''); const [birthDate, setBirth] = useState('');
  const [familyMode, setFamilyMode] = useState<'existing' | 'new'>('existing');
  const [search, setSearch] = useState(''); const [familyId, setFamilyId] = useState('');
  const [representative, setRepresentative] = useState(''); const [phone, setPhone] = useState(''); const [email, setEmail] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [added, setAdded] = useState('');
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  // Android back goes one step back inside the wizard. RN calls the newest BackHandler listener first, so this runs
  // before the navigation stack's listener; returning false on the first step (or «Готово») lets the stack pop the screen.
  const steps = order.filter(s => !(s === 'club' && singleClub));
  const index = steps.indexOf(step);
  const previous = step !== 'done' && index > 0 ? steps[index - 1] : null;
  useEffect(() => {
    if (!previous || !canEditAthletes(role)) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setError(''); setFieldErrors({}); setStep(previous); return true; });
    return () => subscription.remove();
  }, [previous, role, setError]);

  if (!canEditAthletes(role)) return <View style={ui.screen}><View style={ui.content}><ScreenHeader title="Новый спортсмен" purpose="Добавление спортсмена в клуб." onBack={onCancel} />
    <Text style={ui.text}>Новых спортсменов добавляет руководитель клуба или администратор.</Text><Btn kind="primary" accent={accent} title="Назад" onPress={onCancel} /></View></View>;

  const clubPoints = clubId ? pointsOfClub(collections, clubId) : [...points].sort((a, b) => entityName(a).localeCompare(entityName(b), 'ru'));
  const groups = pointId ? groupsOfPoint(collections, pointId) : [];
  const point = points.find(p => sameId(p.id, pointId)); const group = groups.find(g => sameId(g.id, groupId));
  const families = familyMode === 'existing' ? searchFamilies(collections, search) : [];
  const chosenFamily = (collections.families || []).find(f => sameId(f.id, familyId));

  function go(next: Step) { setError(''); setFieldErrors({}); setStep(next); }
  function back() { if (step === 'done' || index <= 0) onCancel(); else go(steps[index - 1]); }
  function nextFromAthlete() {
    const errors: Record<string, string> = {};
    const name = nameError(fullName); if (name) errors.name = name;
    const birth = parseBirthDate(birthDate); if (birth.error !== undefined) errors.birth = birth.error;
    setFieldErrors(errors);
    if (!Object.keys(errors).length) go('family');
  }
  async function submit() {
    const family: FamilyChoice = familyMode === 'existing' ? { mode: 'existing', familyId } : { mode: 'new', representativeName: representative, phone, email };
    if (familyMode === 'new') {
      const errors: Record<string, string> = {};
      if (representative.trim().length < 2) errors.representative = 'Введите имя родителя или представителя';
      const phoneProblem = phoneError(phone); if (phoneProblem) errors.phone = phoneProblem;
      const emailProblem = emailError(email); if (emailProblem) errors.email = emailProblem;
      setFieldErrors(errors);
      if (Object.keys(errors).length) return;
    }
    const draft = buildIntakeCommand({ pointId, groupId: groupId || undefined, fullName, birthDate, family });
    if (await run([draft])) { setAdded(fullName.trim()); setStep('done'); }
  }
  function addAnother() {
    setName(''); setBirth(''); setFamilyId(''); setSearch(''); setRepresentative(''); setPhone(''); setEmail(''); setFamilyMode('existing'); setAdded(''); go('athlete');
  }

  const summary = [clubs.find(c => sameId(c.id, clubId)), point, group].filter(Boolean).map(e => entityName(e!)).join(' → ');
  return <View style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Новый спортсмен" purpose="Клуб, зал, группа и данные спортсмена — по шагам." onBack={back} />
      {step !== 'done' ? <Text style={ui.help}>Шаг {index + 1} из {steps.length}: {titles[step]}</Text> : null}
      {summary && step !== 'club' ? <Text style={ui.strong}>{summary}</Text> : null}

      {step === 'club' ? <><Text style={ui.title}>Выберите клуб</Text><View style={ui.chips}>
        {clubs.map(c => <Chip key={asText(c.id)} label={entityName(c)} selected={sameId(c.id, clubId)} accent={accent} onPress={() => { setClub(asText(c.id)); setPoint(''); setGroup(''); go('point'); }} />)}
      </View></> : null}

      {step === 'point' ? <><Text style={ui.title}>Выберите зал</Text><Text style={ui.help}>Где спортсмен будет заниматься.</Text><View style={ui.chips}>
        {clubPoints.map(p => <Chip key={asText(p.id)} testID={`wizard-hall-${asText(p.id)}`} label={entityName(p)} detail={asText(p.address) || undefined} selected={sameId(p.id, pointId)} accent={accent} onPress={() => { setPoint(asText(p.id)); setGroup(''); go('group'); }} />)}
      </View>{!clubPoints.length ? <Text style={ui.help}>В этом клубе пока нет залов. Их добавляют в разделе «Ещё → Настройка клубов и залов».</Text> : null}</> : null}

      {step === 'group' ? <><Text style={ui.title}>Выберите группу</Text><Text style={ui.help}>Можно пропустить — спортсмен попадёт в список «Без группы» этого зала.</Text>
        <View style={{ marginVertical: 6 }}>
          {groups.map(g => { const coaches = groupCoaches(collections, g.id); return <Chip key={asText(g.id)} testID={`wizard-group-${asText(g.id)}`} label={entityName(g)} detail={coaches.length ? `Тренер: ${coaches.join(', ')}` : 'Тренер не назначен'} selected={sameId(g.id, groupId)} accent={accent} onPress={() => { setGroup(asText(g.id)); go('athlete'); }} />; })}
        </View>
        {!groups.length ? <Text style={ui.help}>В этом зале пока нет групп.</Text> : null}
        <Btn kind={groups.length ? 'outline' : 'primary'} accent={accent} title="Без группы, распределю позже" onPress={() => { setGroup(''); go('athlete'); }} /></> : null}

      {step === 'athlete' ? <><Text style={ui.title}>Данные спортсмена</Text>
        <Field label="Фамилия и имя" value={fullName} onChangeText={setName} autoCapitalize="words" placeholder="Иванов Пётр" error={fieldErrors.name} />
        <Field label="Дата рождения (ДД.ММ.ГГГГ)" value={birthDate} onChangeText={text => setBirth(maskDateInput(text))} keyboardType="numbers-and-punctuation" placeholder="05.03.2015" maxLength={10} error={fieldErrors.birth} />
        <Btn kind="primary" accent={accent} title="Далее" onPress={nextFromAthlete} /></> : null}

      {step === 'family' ? <><Text style={ui.title}>Семья</Text><Text style={ui.help}>Если брат или сестра уже занимается — найдите семью. Иначе создайте новую.</Text>
        <View style={ui.chips}><Chip label="Найти семью" selected={familyMode === 'existing'} accent={accent} onPress={() => { setFamilyMode('existing'); setFieldErrors({}); }} />
          <Chip label="Новая семья" selected={familyMode === 'new'} accent={accent} onPress={() => { setFamilyMode('new'); setFamilyId(''); setFieldErrors({}); }} /></View>
        {familyMode === 'existing' ? <>
          <Field label="Имя родителя, фамилия ребёнка или телефон" value={search} onChangeText={text => { setSearch(text); setFamilyId(''); }} placeholder="Например, Иванова или 900 123" autoCorrect={false} />
          {search.trim().length < 2 ? <Text style={ui.help}>Введите хотя бы 2 буквы или 3 цифры телефона.</Text> : !families.length ? <Text style={ui.help}>Семья не найдена. Проверьте написание или выберите «Новая семья».</Text> : null}
          {/* 0.8.5: most children come from a new family, so the way to it is a big button while nothing is searched or found. */}
          {search.trim().length < 2 || !families.length ? <Btn testID="wizard-new-family" kind="primary" accent={accent} title="Новая семья" accessibilityLabel="Создать новую семью"
            onPress={() => { setFamilyMode('new'); setFamilyId(''); setFieldErrors({}); }} /> : null}
          {families.map(({ family, athletes }) => { const selected = sameId(family.id, familyId); return <Pressable key={asText(family.id)} accessibilityRole="radio" accessibilityState={{ selected }} onPress={() => setFamilyId(asText(family.id))}
            style={[ui.card, { borderWidth: 2, borderColor: selected ? accent : 'transparent' }]}>
            <Text style={ui.strong}>{selected ? '✓ ' : ''}{familyTitle(family)}</Text>
            <Text style={ui.help}>{[familyParentsText(family), athletes.length ? `Дети: ${athletes.map(a => entityName(a)).join(', ')}` : ''].filter(Boolean).join(' · ')}</Text>
          </Pressable>; })}
        </> : <>
          <Field label="Родитель или представитель" value={representative} onChangeText={setRepresentative} autoCapitalize="words" placeholder="Иванова Мария" error={fieldErrors.representative} />
          <Field label="Телефон" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+7 900 123-45-67" error={fieldErrors.phone} />
          <Field testID="wizard-family-email" label="E-mail родителя (необязательно)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} placeholder="ivanova@mail.ru" error={fieldErrors.email} />
        </>}
        {error ? <Text style={ui.error}>{error}</Text> : null}
        {familyMode === 'existing' && !chosenFamily ? <Text style={ui.help}>Чтобы добавить спортсмена, выберите семью из списка или нажмите «Новая семья».</Text> : null}
        <Btn testID="wizard-submit" kind="primary" accent={accent} title={busy ? 'Сохраняем…' : 'Добавить спортсмена'} disabled={busy || (familyMode === 'existing' && !chosenFamily)} onPress={() => void submit()} />
      </> : null}

      {step === 'done' ? <><Text style={ui.title}>Спортсмен добавлен</Text>
        <Text style={[ui.text, { color: colors.success, marginVertical: 8 }]}>{added}{group ? ` — группа «${entityName(group)}»` : point ? ` — зал «${entityName(point)}», без группы` : ''}.</Text>
        <Text style={ui.help}>Запись сохранена на этом устройстве и отправится на сервер, когда будет интернет.</Text>
        <Btn kind="primary" accent={accent} title="Готово" onPress={onDone} />
        <Btn accent={accent} title={group ? 'Добавить ещё в эту же группу' : 'Добавить ещё в этот же зал'} onPress={addAnother} /></> : null}
    </ScrollView></View>;
}
