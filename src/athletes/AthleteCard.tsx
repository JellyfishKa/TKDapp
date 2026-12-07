import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { BackHandler } from '../backHandler';
import { Collections, Entity, Parent, Role, asText, entityName, sameId } from '../types';
import { live, nameWithArchive } from '../archive';
import { formatReceiptAmount, receiptAmount } from '../websitePayments';
import { ScreenHeader, StatusChip, dateTime, maskDateInput, periodLabel, serviceLabel, useUiTheme } from '../ui';
import { athletePaymentStatus, toneChips } from '../paymentStatus';
import { buildAssignPoint, buildAthleteUpdate, buildMembershipToggle, buildParentsSet, familyParents, toDateInput } from './athleteForm';
import { addParent, canAddParent, moveToFirst, removeParent, rowActions, updateParent } from './parentsEditor';
import {
  ageLabel, ageOn, athleteBalance, athleteCoaches, athleteEvents, athleteGroups, athletePoint, athleteStatus, attendanceByMonth, canEditAthletes,
  familyOf, familyTitle, formatKopecks, formatRuDate, groupCoaches, groupsOfPoint, isFormerForCoach, lastVisits, membershipHistory, monthLabel, paymentsByMonth,
  performanceLabel, phoneHref,
} from './athleteStats';
import { AssignPicker } from './AssignPicker';
import { DuplicateNotice } from './DuplicateNotice';
import { canMergeManually } from './mergePick';
import { athleteHall, liveGroups, placeState } from './placement';
import { useNavigation } from '../navigation';
import { athleteSettlements, currentPeriod, methodLabel } from '../monthlyPayments';
import { equipmentPurchases, isEquipmentCharge } from '../equipmentSales';
import { Btn, Chip, Field, OnCommand, Section, confirmAction, useUi, useCommandRunner } from './athleteUi';
import { currentGrade, field } from '../register/profileRules';
import { athleteResults } from '../events/resultRules';
import { AnonymizeBlock, ConsentBlock } from '../consents/ConsentBlock';
import { isAnonymized } from '../consents/consentRules';
import { parentBotLine } from '../parents/parentBot';
import { useLicense } from '../licenseContext';

export type AthleteCardProps = {
  athleteId: string | number; collections: Collections; role: Role; accent: string;
  onCommand: OnCommand; onBack: () => void;
  /** Optional link to «Распределить по группам» (src/athletes/DistributionScreen.tsx) for bulk work. */
  onOpenGroupAssignment?: (athlete: Entity) => void;
  /** Opens «Профиль и аттестация» (register data and grade exams) of this athlete. */
  onOpenProfile?: (athleteId: string | number) => void;
};
type Mode = 'view' | 'details' | 'groups' | 'hall' | 'family';
type CardTab = 'overview' | 'attendance' | 'payments' | 'events' | 'family';

/** Full-screen athlete card. Editors (admin, club leader) can change data, hall and groups; coaches only read. */
export function AthleteCard({ athleteId, collections, role, accent, onCommand, onBack, onOpenGroupAssignment, onOpenProfile }: AthleteCardProps) {
  const { colors } = useUiTheme();
  const ui = useUi();
  const { license } = useLicense();
  const [mode, setMode] = useState<Mode>('view');
  const [cardTab, setCardTab] = useState<CardTab>('overview');
  const [historyOpen, setHistoryOpen] = useState(false); const [allPayments, setAllPayments] = useState(false); const [allAttendance, setAllAttendance] = useState(false);
  const [name, setName] = useState(''); const [birth, setBirth] = useState(''); const [status, setStatus] = useState<'active' | 'inactive'>('active'); const [inactiveFrom, setInactiveFrom] = useState('');
  const [reason, setReason] = useState(''); const [notice, setNotice] = useState('');
  /** 0.9.1: «Изменить контакты» — the edited list of parents (the first one is used for documents). */
  const [parentsDraft, setParentsDraft] = useState<Parent[]>([]);
  /** Receipt being voided (administrator) and the reason typed for it. */
  const [voiding, setVoiding] = useState(''); const [voidReason, setVoidReason] = useState('');
  const nav = useNavigation();
  /** «Saved on the phone, will be sent» is shown only while the change is still waiting to be sent. */
  const [savedNotice, setSavedNotice] = useState(false);
  const { busy, error, setError, run } = useCommandRunner(onCommand);
  const waitingToSend = (collections.athletes || []).find(a => sameId(a.id, athleteId))?.pendingSync === true;
  useEffect(() => { if (!waitingToSend) setSavedNotice(false); }, [waitingToSend]);
  const initialDetails = useRef('');
  const dirtyDetails = mode === 'details' && JSON.stringify([name, birth, status, inactiveFrom, reason]) !== initialDetails.current;
  const leaveEditor = useCallback(() => {
    if (busy) return;
    const leave = () => { setError(''); setMode('view'); };
    if (dirtyDetails) confirmAction('Выйти без сохранения?', 'Введённые изменения в карточке будут потеряны.', 'Выйти без сохранения', leave);
    else leave();
  }, [busy, dirtyDetails, setError]);
  // Android back closes «Изменить данные» / «Изменить группы» first (newest BackHandler listener runs first,
  // before the navigation stack's one). The hall picker is a Modal and closes through onRequestClose.
  useEffect(() => {
    if (mode !== 'details' && mode !== 'groups' && mode !== 'family') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { leaveEditor(); return true; });
    return () => subscription.remove();
  }, [mode, leaveEditor]);
  const athlete = (collections.athletes || []).find(a => sameId(a.id, athleteId));
  if (!athlete) return <View style={ui.screen}><View style={ui.content}><ScreenHeader title="Спортсмен" purpose="Карточка спортсмена." onBack={onBack} />
    <Text style={ui.strong}>Спортсмен не найден</Text><Text style={ui.help}>Возможно, он ещё не загружен. Обновите данные и откройте карточку снова.</Text></View></View>;

  const placement = placeState(collections, athlete, role);
  /**
   * Coach looking at an athlete who left the coach's groups (kept only for the attendance history); 0.8.2: also a club
   * leader looking at a former member or one who trains in another club (name only, the server refuses changes).
   */
  const former = isFormerForCoach(collections, athlete, role) || (role === 'club_leader' && (placement === 'former' || placement === 'elsewhere'));
  const editor = canEditAthletes(role) && !former;
  const age = ageOn(athlete.birthDate); const inactive = athleteStatus(athlete) === 'inactive';
  const place = athletePoint(collections, athlete); const groups = athleteGroups(collections, athlete.id);
  const history = membershipHistory(collections, athlete.id); const coaches = athleteCoaches(collections, athlete.id);
  const attendance = attendanceByMonth(collections, athlete.id); const visits = lastVisits(collections, athlete.id, 5);
  // Equipment sales are paid on the spot and listed on their own, never as a month or a debt.
  const billing: Collections = { ...collections, charges: (collections.charges || []).filter(c => !isEquipmentCharge(c)) };
  const payments = paymentsByMonth(billing, athlete.id); const balance = athleteBalance(billing, athlete.id);
  const events = athleteEvents(collections, athlete.id); const results = athleteResults(collections, athlete.id); const family = familyOf(collections, athlete);
  const settlements = athleteSettlements(billing, athlete.id);
  const purchases = equipmentPurchases(collections, athlete.id);
  const monthStatus = athletePaymentStatus(collections, athlete.id, currentPeriod());
  const parents = family ? familyParents(family) : [];
  const pending = athlete.pendingSync === true;
  // Technical grade (latest valid exam) and sport rank («НЕТ» = no rank) shown under the name.
  const rank = field(athlete, 'sportRank');
  const grading = [currentGrade(collections, athlete.id), rank && rank !== 'НЕТ' ? rank : ''].filter(Boolean).join(' · ');

  async function call(href: string, number: string) {
    try { await Linking.openURL(href); } catch { setError('Не удалось открыть звонок. Наберите номер вручную: ' + number); }
  }
  function openDetails() {
    initialDetails.current = JSON.stringify([entityName(athlete!), toDateInput(athlete!.birthDate), inactive ? 'inactive' : 'active', toDateInput(athlete!.inactiveFrom), '']);
    setName(entityName(athlete!)); setBirth(toDateInput(athlete!.birthDate)); setStatus(inactive ? 'inactive' : 'active');
    setInactiveFrom(toDateInput(athlete!.inactiveFrom)); setReason(''); setError(''); setMode('details');
  }
  async function saveDetails() {
    const leaving = status === 'inactive' && !inactive;
    const draft = buildAthleteUpdate(athlete!, { fullName: name, birthDate: birth, status, inactiveFrom, reason: leaving ? reason : '' });
    const send = async () => { if (await run([draft])) { setMode('view'); setNotice(''); setSavedNotice(true); } };
    if (draft.ok && leaving) confirmAction('Отметить, что не занимается?', `${entityName(athlete!)} будет скрыт из списков. Причина: «${reason.trim()}». Вернуть можно в любой момент.`, 'Да, не занимается', () => void send());
    else await send();
  }
  function openFamily() {
    setParentsDraft(family ? familyParents(family) : []); setError(''); setCardTab('family'); setMode('family');
  }
  async function saveFamily() {
    if (!family) return;
    if (await run([buildParentsSet(family, parentsDraft)])) { setMode('view'); setNotice('Контакты родителей сохранены.'); }
  }
  async function toggleGroup(group: Entity, active: boolean) {
    const send = async () => { if (await run([buildMembershipToggle(collections, group.id, athlete!.id, active)])) setNotice(active ? `Добавлен в группу «${entityName(group)}».` : `Убран из группы «${entityName(group)}».`); };
    if (active) await send();
    else confirmAction('Убрать из группы?', `${entityName(athlete!)} больше не будет в списке группы «${entityName(group)}». История посещений сохранится.`, 'Убрать', () => void send());
  }
  async function saveHall(pointId: string, groupId: string | null) {
    const drafts = [];
    if (!sameId(athlete!.homePointId, pointId)) drafts.push(buildAssignPoint(athlete!, pointId));
    if (groupId && !groups.some(g => sameId(g.group.id, groupId))) drafts.push(buildMembershipToggle(collections, groupId, athlete!.id, true));
    if (!drafts.length) { setMode('view'); return; }
    if (await run(drafts)) { setMode('view'); setNotice('Зал сохранён.'); }
  }

  if (mode === 'hall') return <Modal visible animationType="slide" onRequestClose={() => setMode('view')}>
    <AssignPicker collections={collections} accent={accent} title="Зал и группа" athleteName={entityName(athlete)} initialPointId={asText(athlete.homePointId || place.point?.id || '')}
      busy={busy} error={error} onCancel={() => { setError(''); setMode('view'); }} onConfirm={(pointId, groupId) => void saveHall(pointId, groupId)} /></Modal>;

  /** Administrator's void of a cash/transfer receipt (an equipment sale is cancelled with it). */
  const voidForm = (key: string, amount: number, method: string) => <View style={ui.card}>
    <Field testID="void-reason-input" label="Почему отменяете запись?" value={voidReason} onChangeText={setVoidReason} placeholder="Например: ошибочно записали сумму" multiline maxLength={1000} />
    {error ? <Text style={ui.error}>{error}</Text> : null}
    <Btn testID="void-submit" kind="danger" accent={accent} disabled={busy} title={busy ? 'Сохраняем…' : 'Отменить запись'} onPress={() => {
      if (voidReason.trim().length < 3) { setError('Укажите причину отмены.'); return; }
      confirmAction('Отменить запись об оплате?', `${formatKopecks(amount)} (${methodLabel(method)}) больше не будет считаться оплатой. Причина: «${voidReason.trim()}».`, 'Отменить запись', () => void run([{ ok: true, type: 'settlement.void', payload: { settlementId: Number(key), reason: voidReason.trim() } }]).then(ok => { if (ok) { setVoiding(''); setNotice('Запись об оплате отменена.'); } }));
    }} />
    <Btn kind="quiet" accent={accent} title="Не отменять" onPress={() => { setError(''); setVoiding(''); }} />
  </View>;
  const shownPayments = allPayments ? payments : payments.slice(0, 4);
  const shownAttendance = allAttendance ? attendance : attendance.slice(0, 6);
  // 0.8.1: groups of the athlete's live hall plus the athlete's own groups in other halls, so that every current group
  // can also be left from here (before, a group of another hall was not listed and could not be removed).
  const groupsHall = athleteHall(collections, athlete);
  const groupChoices = groupsHall
    ? [...groupsOfPoint(collections, groupsHall.id), ...liveGroups(collections, athlete.id).filter(g => !sameId(g.pointId, groupsHall.id))]
    : live(collections.groups);
  const elsewhere = placement === 'elsewhere';

  return <View style={ui.screen}>
    <ScrollView contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled">
      <ScreenHeader title="Карточка спортсмена" purpose="Данные, группы, посещаемость и оплаты." onBack={mode === 'view' ? onBack : leaveEditor} />
      <View style={ui.card}>
        <Text style={ui.title}>{entityName(athlete)}</Text>
        {grading ? <Text testID="athlete-card-grade" style={ui.strong}>{grading}</Text> : null}
        <Text style={ui.text}>{[ageLabel(age), formatRuDate(athlete.birthDate) ? `родился(ась) ${formatRuDate(athlete.birthDate)}` : 'дата рождения не указана'].filter(Boolean).join(' · ')}</Text>
        {former ? <View style={[ui.badge, { backgroundColor: colors.page }]}><Text style={[ui.badgeText, { color: colors.muted }]}>Больше не занимается в ваших группах</Text></View>
          : <View style={[ui.badge, { backgroundColor: inactive ? colors.dangerBg : colors.successBg }]}><Text style={[ui.badgeText, { color: inactive ? colors.danger : colors.success }]}>
            {inactive ? `Не занимается${formatRuDate(athlete.inactiveFrom) ? ` с ${formatRuDate(athlete.inactiveFrom)}` : ''}` : 'Занимается'}</Text></View>}
      </View>
      {mode === 'view' && !isAnonymized(athlete) && !pending && !asText(athlete.id).startsWith('local:') ? (
        <DuplicateNotice collections={collections} athleteId={athlete.id} role={role} />
      ) : null}
      {savedNotice && pending ? <Text style={[ui.help, { color: colors.success }]} accessibilityLiveRegion="polite">Изменения сохранены на этом устройстве и отправятся на сервер, когда будет интернет.</Text>
        : pending ? <Text style={ui.help}>Есть изменения, которые ещё не отправлены на сервер.</Text> : null}
      {notice ? <Text style={[ui.help, { color: colors.success }]} accessibilityLiveRegion="polite">{notice}</Text> : null}
      {error && mode !== 'details' && mode !== 'family' ? <Text style={ui.error}>{error}</Text> : null}
      {/* 0.8.5: the administrator's note (read-only here) for the administrator and the club leader. */}
      {(role === 'federation_admin' || role === 'club_leader') && asText(athlete.adminNote).trim()
        ? <View testID="athlete-card-admin-note" style={ui.card}><Text style={ui.label}>Заметка администратора</Text><Text style={ui.text}>{asText(athlete.adminNote).trim()}</Text></View> : null}
      {mode !== 'details' ? <View style={ui.chips}>
        {([
          { id: 'overview', label: 'Обзор' },
          { id: 'attendance', label: 'Посещения' },
          { id: 'payments', label: 'Оплаты' },
          { id: 'events', label: 'Турниры' },
          { id: 'family', label: 'Семья' },
        ] as Array<{ id: CardTab; label: string }>).map(tabItem => (
          <Chip key={tabItem.id} testID={`athlete-tab-${tabItem.id}`} label={tabItem.label} selected={cardTab === tabItem.id} accent={accent} onPress={() => setCardTab(tabItem.id)} />
        ))}
      </View> : null}
      {/* 0.8.5: name, birth date and status are edited right under the name (the form used to be at the very bottom). */}
      {mode === 'details' ? <Section title="Изменить данные">
        <Field label="Фамилия и имя" value={name} onChangeText={setName} autoCapitalize="words" />
        <Field label="Дата рождения (ДД.ММ.ГГГГ)" value={birth} onChangeText={text => setBirth(maskDateInput(text))} keyboardType="numbers-and-punctuation" placeholder="05.03.2015" maxLength={10} />
        <Text style={ui.label}>Статус</Text>
        <View style={ui.chips}><Chip testID="athlete-status-active" label="Занимается" selected={status === 'active'} accent={accent} onPress={() => setStatus('active')} /><Chip testID="athlete-status-inactive" label="Не занимается" selected={status === 'inactive'} accent={accent} onPress={() => setStatus('inactive')} /></View>
        {status === 'inactive' ? <Field label="Не занимается с (ДД.ММ.ГГГГ, пусто — сегодня)" value={inactiveFrom} onChangeText={text => setInactiveFrom(maskDateInput(text))} keyboardType="numbers-and-punctuation" maxLength={10} /> : null}
        {status === 'inactive' && !inactive ? <Field testID="athlete-inactive-reason" label="Почему спортсмен больше не занимается?" value={reason}
          onChangeText={text => { setReason(text); if (text.trim()) setError(''); }} placeholder="Например: переехал, перешёл в другой клуб" multiline maxLength={1000} /> : null}
        {error ? <Text style={ui.error}>{error}</Text> : null}
        <Btn testID="athlete-details-save" kind="primary" accent={accent} title={busy ? 'Сохраняем…' : 'Сохранить'} disabled={busy} onPress={() => void saveDetails()} />
        <Btn kind="quiet" accent={accent} title="Отмена" disabled={busy} onPress={leaveEditor} />
      </Section> : null}
      {mode !== 'details' ? <>
      {cardTab === 'overview' ? <>
      {editor && mode === 'view' && !isAnonymized(athlete) ? <Btn testID="athlete-details-edit" accent={accent} title={pending ? 'Ждёт отправки' : 'Изменить имя, дату рождения или статус'} disabled={pending} onPress={openDetails} /> : null}
      {editor && pending ? <Text style={ui.help}>Предыдущее изменение ещё не отправлено. Изменить данные или зал снова можно, когда оно уйдёт на сервер.</Text> : null}
      {onOpenProfile && !former ? <Btn testID="athlete-card-profile" accent={accent} title="Вес, документы и аттестация" accessibilityLabel={`Вес, документы и аттестация: ${entityName(athlete)}`} onPress={() => onOpenProfile(athlete.id)} /> : null}

      <Section title="Зал и группы">
        <View style={ui.card}>
        <Text style={ui.strong}>{place.point ? nameWithArchive(place.point) : 'Зал не назначен'}</Text>
        {place.club ? <Text style={ui.help}>{entityName(place.club)}</Text> : null}
        {groups.length ? groups.map(g => <View key={asText(g.group.id)} style={ui.row}><Text style={ui.text}>{nameWithArchive(g.group)}</Text>
          {g.pointName && !sameId(g.point?.id, place.point?.id) ? <Text style={ui.help}>{g.pointName}</Text> : null}</View>)
          : <Text style={ui.help}>{elsewhere ? 'Занимается в группе другого клуба.' : former ? 'Больше не занимается в ваших группах. Его посещения ваших занятий сохранены.' : 'Не состоит ни в одной группе.'}</Text>}
        {history.length ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: historyOpen }} onPress={() => setHistoryOpen(!historyOpen)} style={ui.link}>
          <Text style={[ui.strong, { color: colors.ink }]}>{historyOpen ? '▾' : '›'} История групп ({history.length})</Text></Pressable> : null}
        {historyOpen ? history.map((h, index) => <View key={`${h.groupId}:${h.startsAt}:${index}`} style={ui.row}><Text style={ui.text}>{h.groupName}</Text>
          <Text style={ui.help}>{h.startUnknown ? 'с начала учёта' : `с ${formatRuDate(h.startsAt)}`}{h.open ? ' · сейчас' : ` по ${formatRuDate(h.endsAt) || '—'}`}</Text></View>) : null}
        </View>
        {editor ? <><Btn accent={accent} title={pending ? 'Изменить зал · ждёт отправки' : 'Изменить зал'} disabled={pending} onPress={() => { setError(''); setMode('hall'); }} />
          <Btn accent={accent} title={mode === 'groups' ? 'Готово' : 'Изменить группы'} onPress={() => { setError(''); setMode(mode === 'groups' ? 'view' : 'groups'); }} />
          {onOpenGroupAssignment ? <Btn kind="quiet" accent={accent} title="Открыть распределение по группам" onPress={() => onOpenGroupAssignment(athlete)} /> : null}</> : null}
        {editor && mode === 'groups' ? <View style={ui.card}>
          <Text style={ui.help}>{groupsHall ? `Группы зала «${entityName(groupsHall)}» и текущие группы спортсмена.` : 'Все доступные группы. Чтобы сузить список, назначьте зал.'} Спортсмен может быть в нескольких группах.</Text>
          {groupChoices.map(group => {
            const member = groups.some(g => sameId(g.group.id, group.id));
            const coachNames = groupCoaches(collections, group.id);
            return <View key={asText(group.id)} style={[ui.row, ui.rowLine]}><View style={{ flex: 1 }}><Text style={ui.text}>{entityName(group)}</Text>
              <Text style={ui.help}>{coachNames.length ? `Тренер: ${coachNames.join(', ')}` : 'Тренер не назначен'}</Text></View>
              <Btn kind={member ? 'danger' : 'outline'} accent={accent} disabled={busy} title={member ? 'Убрать' : 'Добавить'} accessibilityLabel={`${member ? 'Убрать из группы' : 'Добавить в группу'} ${entityName(group)}`} onPress={() => void toggleGroup(group, !member)} /></View>;
          })}
          {!groupChoices.length ? <Text style={ui.help}>Групп пока нет.</Text> : null}
        </View> : null}
      </Section>

      {former ? null : <Section title="Тренеры">
        <View style={ui.card}>
        {coaches.length ? coaches.map(c => <View key={c.staffId} style={ui.row}><Text style={ui.text}>{c.name}</Text><Text style={ui.help}>{c.groupNames.join(', ')}</Text></View>)
          : <Text style={ui.help}>{groups.length ? 'Тренеры групп не указаны.' : 'Тренер появится после назначения в группу.'}</Text>}
        </View>
      </Section>}

      <Section title="Сводка по оплатам и контактам">
        <View style={ui.card}>
          <View style={ui.rowLine}><Text style={ui.strong}>{periodLabel(monthStatus.period, true)}</Text><StatusChip label={monthStatus.label} tone={toneChips[monthStatus.tone]} /></View>
          <Text style={ui.help}>Осталось оплатить: {formatKopecks(balance.due)}</Text>
          {!former ? <Btn kind="primary" accent={accent} title="Принять оплату" onPress={() => nav.navigate({ name: 'acceptPayment', athleteId: athlete.id })} /> : null}
          <Btn kind="quiet" accent={accent} title="Вся история оплат" onPress={() => setCardTab('payments')} />
        </View>
        {parents[0] ? <View style={ui.card}>
          <Text style={ui.label}>Основной контакт</Text>
          <Text style={ui.text}>{parents[0].fullName.trim() || 'Родитель'}</Text>
          <Text style={ui.help}>{parents[0].phone.trim() || 'Телефон не указан'}</Text>
          {phoneHref(parents[0].phone.trim()) ? <Btn kind="outline" accent={accent} title={`Позвонить ${parents[0].phone.trim()}`} onPress={() => void call(phoneHref(parents[0].phone.trim())!, parents[0].phone.trim())} /> : null}
          <Btn kind="quiet" accent={accent} title="Все контакты семьи" onPress={() => setCardTab('family')} />
        </View> : null}
      </Section>

      <ConsentBlock athlete={athlete} collections={collections} role={role} accent={accent} onCommand={onCommand} former={former} />

      {!editor ? <Text style={ui.help}>{former && canEditAthletes(role) ? 'Спортсмен не в ваших группах: его данные меняет его клуб или администратор.' : 'Данные спортсмена меняет руководитель клуба или администратор.'}</Text> : null}
      {mode === 'view' && canMergeManually(role) ? <Section title="Дополнительно">
        {!isAnonymized(athlete) && !pending && !asText(athlete.id).startsWith('local:') && canMergeManually(role) ? (
          <Btn testID="athlete-merge-pick" kind="outline" accent={accent} title="Найти дубликат карточки" onPress={() => nav.navigate({ name: 'mergePick', athleteId: athlete.id })} />
        ) : null}
        <AnonymizeBlock athlete={athlete} role={role} accent={accent} onCommand={onCommand} />
      </Section> : null}
      </> : null}

      {cardTab === 'attendance' ? <Section title="Посещаемость" hint="Сколько занятий посетил из тех, что прошли в его группах. Занятия в других группах (гостем) тоже засчитываются.">
        <View style={ui.card}>
        {shownAttendance.length ? shownAttendance.map(m => <View key={m.month} style={[ui.row, ui.rowLine]}><Text style={ui.text}>{monthLabel(m.month)}</Text>
          <Text style={ui.strong}>{m.visits} из {m.held}{m.percent === null ? '' : ` · ${m.percent}%`}{m.guest ? ` · гостем: ${m.guest}` : ''}</Text></View>) : <Text style={ui.help}>Занятий пока не было.</Text>}
        </View>
        {attendance.length > 6 ? <Btn kind="quiet" accent={accent} title={allAttendance ? 'Свернуть' : 'Показать все месяцы'} onPress={() => setAllAttendance(!allAttendance)} /> : null}
        {visits.length ? <View style={ui.card}><Text style={ui.label}>Последние посещения</Text>
          {visits.map(v => <View key={v.lessonId} style={ui.row}><Text style={ui.text}>{dateTime(v.startsAt) || 'Дата не указана'}</Text><Text style={ui.help}>{v.title}</Text></View>)}</View> : null}
      </Section> : null}

      {cardTab === 'payments' ? <Section title="Оплаты">
        {/* 0.8.5: is this month paid in full (subscription + no open equipment / tournament bills) and where the money came from. */}
        <View testID="athlete-card-month-status" style={ui.card}>
          <View style={ui.rowLine}><Text style={ui.strong}>{periodLabel(monthStatus.period, true)}</Text><StatusChip label={monthStatus.label} tone={toneChips[monthStatus.tone]} /></View>
          {monthStatus.tone !== 'full' ? <Text style={ui.text}>{monthStatus.headline}</Text> : null}
          {monthStatus.payment.paid ? <Text style={ui.help}>Откуда деньги: {monthStatus.sourcesText}</Text> : null}
          {monthStatus.debts.length ? <><Text style={[ui.label, { marginTop: 8 }]}>Другие долги</Text>
            {monthStatus.debts.map(debt => <Text key={debt.label} style={ui.text}>• {debt.label}: {formatKopecks(debt.amount)}</Text>)}</> : null}
        </View>
        <View style={ui.card}><Text style={ui.help}>Осталось оплатить</Text><Text style={[ui.title, { color: balance.due > 0 ? colors.danger : colors.success }]}>{formatKopecks(balance.due)}</Text>
          {balance.reconciliationRequired ? <Text style={[ui.help, { color: colors.warning }]}>Есть старый платёж с сайта, который нужно сверить. Сумма может быть меньше.</Text> : null}
          {balance.invalidCharges ? <Text style={[ui.help, { color: colors.warning }]}>Некоторые суммы не распознаны — проверьте их на сайте.</Text> : null}</View>
        {former ? null : <Btn testID="athlete-card-accept-payment" kind="primary" accent={accent} title="Принять оплату" accessibilityLabel={`Принять оплату от ${entityName(athlete)}`} onPress={() => nav.navigate({ name: 'acceptPayment', athleteId: athlete.id })} />}
        {!former && balance.due > 0 && family?.id != null ? <Btn kind="outline" accent={accent} title="Напомнить семье в VK" onPress={() => nav.navigate({ name: 'debtReminders', familyId: asText(family.id) })} /> : null}
        {former ? null : <Btn accent={accent} title="Продажа экипировки" accessibilityLabel={`Записать продажу экипировки для ${entityName(athlete)}`} testID="equipment-sale-open" onPress={() => nav.navigate({ name: 'equipmentSale', athleteId: athlete.id })} />}
        {shownPayments.length ? shownPayments.map(m => <View key={m.month || 'unknown'} style={ui.card}>
          <View style={ui.rowLine}><Text style={ui.strong}>{monthLabel(m.month)}</Text>{m.charges.length ? <Text style={[ui.strong, { color: m.due > 0 ? colors.danger : colors.success }]}>{m.due > 0 ? `долг ${formatKopecks(m.due)}` : 'оплачено'}</Text> : null}</View>
          {m.charges.map(line => <Text key={asText(line.charge.id)} style={ui.help}>{line.title}: {line.invalid ? 'сумма требует проверки' : `${line.discount ? line.amountText : formatKopecks(line.amount)}, оплачено ${formatKopecks(line.paid)}${line.due > 0 ? `, осталось ${formatKopecks(line.due)}` : ''}`}{line.reconciliationRequired ? ' · нужна сверка' : ''}{line.charge.pendingSync ? ' · ждёт отправки' : ''}</Text>)}
          {m.receipts.map(r => { const amount = receiptAmount(r); return <Text key={asText(r.id)} style={ui.help}>Оплата с сайта: {amount === null ? 'сумма требует проверки' : formatReceiptAmount(amount)} · {asText(r.serviceCode).trim() ? serviceLabel(r.serviceCode) : 'услуга не указана'}</Text>; })}
          {!former && m.due > 0 && /^\d{4}-\d{2}$/.test(m.month) && m.charges.some(line => line.charge.kind === 'monthly_subscription')
            ? <Btn kind="outline" accent={accent} title={`Принять оплату за ${monthLabel(m.month)}`} onPress={() => nav.navigate({ name: 'acceptPayment', athleteId: athlete.id, period: `${m.month}-01` })} /> : null}
        </View>) : <Text style={ui.help}>Начислений и оплат пока нет.</Text>}
        {payments.length > 4 ? <Btn kind="quiet" accent={accent} title={allPayments ? 'Свернуть' : 'Показать все месяцы'} onPress={() => setAllPayments(!allPayments)} /> : null}
        {settlements.length ? <View style={ui.card}><Text style={ui.label}>Наличные и переводы</Text>
          {settlements.map(line => {
            const key = asText(line.settlement.id);
            const canVoid = role === 'federation_admin' && !line.voided && !line.pending && !key.startsWith('local:');
            return <View key={key} style={ui.row}>
              <Text style={[ui.text, line.voided && { textDecorationLine: 'line-through', color: colors.muted }]}>{formatKopecks(line.amount)} · {methodLabel(line.method)}{line.period ? ` · за ${monthLabel(line.period.slice(0, 7))}` : ''}</Text>
              <Text style={ui.help}>{[line.pending ? 'ждёт отправки' : dateTime(line.createdAt), line.recordedBy ? `принял(а) ${line.recordedBy}` : ''].filter(Boolean).join(' · ')}</Text>
              {line.voided ? <Text style={[ui.help, { color: colors.danger }]}>Запись отменена{line.voidReason ? `: ${line.voidReason}` : ''}{line.pending ? ' · ждёт отправки' : ''}</Text> : null}
              {canVoid && voiding !== key ? <Btn testID={`settlement-void-${key}`} kind="quiet" accent={accent} title="Отменить запись" accessibilityLabel={`Отменить запись об оплате ${formatKopecks(line.amount)}`} onPress={() => { setError(''); setVoidReason(''); setVoiding(key); }} /> : null}
              {canVoid && voiding === key ? voidForm(key, line.amount, line.method) : null}
            </View>;
          })}</View> : null}
        {purchases.length ? <View style={ui.card}><Text style={ui.label}>Экипировка</Text>
          {purchases.map(line => {
            const key = asText(line.settlement?.id ?? line.charge.id);
            const canVoid = role === 'federation_admin' && !line.cancelled && !line.pending && !!line.settlement && !key.startsWith('local:');
            return <View key={`equipment:${asText(line.charge.id)}`} style={ui.row}>
              <Text style={[ui.text, line.cancelled && { textDecorationLine: 'line-through', color: colors.muted }]}>{line.item}{line.quantity && line.quantity > 1 ? ` × ${line.quantity}` : ''} · {formatKopecks(line.amount)}{line.method ? ` · ${methodLabel(line.method)}` : ''}</Text>
              <Text style={ui.help}>{[line.pending ? 'ждёт отправки' : dateTime(line.createdAt), line.recordedBy ? `продал(а) ${line.recordedBy}` : '', line.note].filter(Boolean).join(' · ')}</Text>
              {line.cancelled ? <Text style={[ui.help, { color: colors.danger }]}>Продажа отменена{line.voidReason ? `: ${line.voidReason}` : ''}{line.pending ? ' · ждёт отправки' : ''}</Text> : null}
              {canVoid && voiding !== key ? <Btn testID={`equipment-void-${asText(line.charge.id)}`} kind="quiet" accent={accent} title="Отменить продажу" accessibilityLabel={`Отменить продажу ${line.item}`} onPress={() => { setError(''); setVoidReason(''); setVoiding(key); }} /> : null}
              {canVoid && voiding === key ? voidForm(key, line.amount, line.method) : null}
            </View>;
          })}</View> : null}
      </Section> : null}

      {cardTab === 'events' ? <>
      <View testID="athlete-results"><Section title="Результаты турниров">
        <View style={ui.card}>
        {results.length ? results.map(r => <View key={r.key} style={ui.row}><Text style={ui.text}>{r.discipline} — {r.place}</Text>
          <Text style={ui.help}>{[r.eventTitle, r.level, formatRuDate(r.startsOn), r.note, r.pending ? 'ждёт отправки' : ''].filter(Boolean).join(' · ')}</Text></View>)
          : <Text style={ui.help}>Результатов турниров пока нет.</Text>}
        </View>
      </Section></View>

      <Section title="Турниры и сборы">
        <View style={ui.card}>
        {events.length ? events.map(e => <View key={asText(e.entry.id)} style={ui.row}><Text style={ui.text}>{e.title}</Text>
          <Text style={ui.help}>{[formatRuDate(e.startsOn), e.statusLabel].filter(Boolean).join(' · ')}</Text>
          {e.performances.map(p => <Text key={asText(p.id)} style={ui.help}>• {performanceLabel(p)}</Text>)}</View>) : <Text style={ui.help}>Не участвовал в турнирах.</Text>}
        </View>
      </Section>
      </> : null}

      {cardTab === 'family' ? <Section title="Родители">
        {family ? <><View style={ui.card}>{parents.map((parent, index) => { const parentTel = phoneHref(parent.phone.trim()); return <View key={index} style={ui.row}>
            <Text style={ui.text}>{parent.fullName.trim() || 'Имя не указано'}</Text><Text style={ui.help}>{parent.phone.trim() || 'Телефон не указан'}</Text>
            {parent.email.trim() ? <Text style={ui.help}>{parent.email.trim()}</Text> : null}
            {parentTel ? <Btn kind={index === 0 ? 'primary' : 'outline'} accent={accent} title={`Позвонить ${parent.phone.trim()}`} accessibilityLabel={`Позвонить родителю по номеру ${parent.phone.trim()}`} onPress={() => void call(parentTel, parent.phone.trim())} /> : null}</View>; })}
          {family.pendingSync === true ? <Text style={ui.help}>Новые контакты ждут отправки на сервер.</Text> : null}
          {family.id != null ? <Text style={ui.help}>{parentBotLine(collections, family.id, license)}</Text> : null}</View>
          {/* 0.8.5: the administrator and the athlete's club leader fix the parents' name, phone and e-mail (also offline). */}
          {editor && mode === 'family' ? <View testID="family-edit-form" style={ui.card}>
            {parentsDraft.map((parent, index) => { const actions = rowActions(editor, parentsDraft.length, index); return <View key={index} style={ui.card}>
              <Text style={ui.label}>{index === 0 ? 'Родитель 1 (первый)' : `Родитель ${index + 1}`}</Text>
              <Field testID={`family-edit-name-${index}`} label="ФИО" value={parent.fullName} onChangeText={text => setParentsDraft(updateParent(parentsDraft, index, 'fullName', text))} autoCapitalize="words" placeholder="Иванова Мария" maxLength={255} />
              <Field testID={`family-edit-phone-${index}`} label="Телефон" value={parent.phone} onChangeText={text => setParentsDraft(updateParent(parentsDraft, index, 'phone', text))} keyboardType="phone-pad" placeholder="+7 900 123-45-67" maxLength={32} />
              <Field testID={`family-edit-email-${index}`} label="E-mail (необязательно)" value={parent.email} onChangeText={text => setParentsDraft(updateParent(parentsDraft, index, 'email', text))} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} placeholder="ivanova@mail.ru" maxLength={254} />
              {actions.canMoveFirst ? <Btn testID={`family-edit-first-${index}`} kind="outline" accent={accent} title="Сделать первым" onPress={() => setParentsDraft(moveToFirst(parentsDraft, index))} /> : null}
              {actions.canRemove ? <Btn testID={`family-edit-remove-${index}`} kind="danger" accent={accent} title="Удалить" accessibilityLabel={`Удалить родителя ${index + 1}`}
                onPress={() => confirmAction('Удалить родителя?', `${parent.fullName.trim() || parent.phone.trim() || `Родитель ${index + 1}`} будет убран из списка после сохранения.`, 'Удалить', () => setParentsDraft(removeParent(parentsDraft, index)))} /> : null}
            </View>; })}
            {canAddParent(parentsDraft) ? <Btn testID="family-edit-add" kind="outline" accent={accent} title="Добавить родителя" onPress={() => setParentsDraft(addParent(parentsDraft))} /> : null}
            {error ? <Text style={ui.error}>{error}</Text> : null}
            <Btn testID="family-edit-save" kind="primary" accent={accent} title={busy ? 'Сохраняем…' : 'Сохранить'} disabled={busy} onPress={() => void saveFamily()} />
            <Btn kind="quiet" accent={accent} title="Отмена" onPress={() => { setError(''); setMode('view'); }} />
          </View> : null}
          {editor && mode !== 'family' && !isAnonymized(athlete) && !asText(family.id).startsWith('local:') ? <Btn testID="family-edit-open" accent={accent}
            title={family.pendingSync === true ? 'Изменить контакты · ждёт отправки' : 'Изменить контакты'} disabled={family.pendingSync === true}
            accessibilityLabel={`Изменить контакты родителей: ${familyTitle(family)}`} onPress={openFamily} /> : null}</>
          : <Text style={ui.help}>Семья не указана.</Text>}
      </Section> : null}
      </> : null}
    </ScrollView></View>;
}
