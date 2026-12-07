import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, TextInput, ToastAndroid, View } from 'react-native';
import { getSession as getStoredSession } from '../local';
import { foregroundOn, readableAccent } from '../theme';
import { Collections, Command, Entity, Role, asText, entityName, sameId } from '../types';
import { live } from '../archive';
import { StaffMember, createInvite, fetchStaff, grantClub, grantStaffGroup, grantStaffPoint, revokeStaffGroup, setStaffActive, updateStaff } from './staffApi';
import { EMAIL_PATTERN, canCoach, canReceiveGrants, groupCoaches, inviteShareMessage, leaderClubNames, memberGroupIds, roleLabel, staffEditDraft, staffEditRights, staffHalls } from './staffLogic';
import { CoachTarget, CommandDraft, clubCoachState, coachClubCommand, coachGroupCommand, isGroupCoach, leaderClubRemoval, pendingLeaderRemoval } from './coachAssignment';
import { makeStyles, radius, ScreenHeader, space, touch, type, useUiTheme } from '../ui';
import { shareText } from '../shareText';
import { showAlert } from '../ui/dialog';

type Session = { base: string; token: string };
export type StaffScreenProps = {
  base: string;
  role: Role;
  collections: Collections;
  accent: string;
  /** Id of the signed-in staff member; used to stop admins from switching themselves off. */
  staffId?: string | number;
  /** Called after any successful change so the caller can resync. */
  onChanged: () => Promise<void>;
  onBack: () => void;
  /** Defaults to the stored session (same as OrganizationSetup). */
  getSession?: () => Promise<Session | null>;
  /**
   * 0.8.1: queues an offline command (App `add`). When given, coach assignment goes through coach.group.set /
   * coach.club.set: any active staff member (administrators and the signed-in person too) can be made a coach, also
   * offline. Without it the screen uses the older REST grants (coaches and club leaders only).
   */
  onCommand?: (type: string, payload: Record<string, unknown>) => Promise<void>;
  /** Name of the signed-in staff member for «Я тренер этой группы». */
  staffName?: string;
  /** 0.8.5: commands saved on the phone and not sent yet (a leader's removal from a club shows «ждёт отправки»). */
  pending?: Command[];
};


/** Short Android toast for the result of an action (the same text is also drawn inline where the action was started). */
function toast(message: string) {
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.SHORT);
}

function confirm(title: string, message: string, action: string): Promise<boolean> {
  return new Promise(resolve => showAlert(title, message, [
    { text: 'Отмена', style: 'cancel', onPress: () => resolve(false) },
    { text: action, style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) }));
}

/** «Тренеры группы» block for a group screen. Uses synced `staffGrants` unless a loaded staff list is passed. */
export function GroupCoaches({ groupId, collections, staff }: { groupId: string | number; collections: Collections; staff?: StaffMember[] }) {
  const s = useStyles();
  const coaches = groupCoaches(groupId, collections, staff).filter(coach => coach.active);
  return <View style={s.groupCoaches}>
    <Text style={s.label}>Тренеры группы</Text>
    {coaches.length
      ? coaches.map(coach => <Text key={coach.staffId} style={s.body}>{coach.name} · {roleLabel(coach.role).toLocaleLowerCase('ru')}</Text>)
      : <Text style={s.help}>Тренер не назначен. Назначить можно в разделе «Ещё → Тренеры и доступ».</Text>}
  </View>;
}

export function StaffScreen({ base, role, collections, accent, staffId, onChanged, onBack, getSession = getStoredSession, onCommand, staffName, pending = [] }: StaffScreenProps) {
  const s = useStyles();
  const points = live(collections.points);
  const groups = live(collections.groups);
  const clubs = live(collections.clubs);
  const manager = role !== 'coach';
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [mode, setMode] = useState<'people' | 'groups'>('people');
  const [showInactive, setShowInactive] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [pointId, setPointId] = useState('');
  const [inviting, setInviting] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'coach' | 'club_leader'>('coach');
  const [inviteMessage, setInviteMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  /** 0.8.x «Изменить ФИО и почту»: the staff member being edited and the form. */
  const [editId, setEditId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  /** Staff member whose card the last action came from: its result is shown inside that card, not at the top of the page. */
  const [scope, setScope] = useState<number | null>(null);
  const { colors } = useUiTheme();
  const link = readableAccent(accent, colors);
  const onAccent = foregroundOn(accent);

  // A ref keeps an inline getSession prop from re-triggering the initial load on every render.
  const sessionSource = useRef(getSession);
  sessionSource.current = getSession;
  const session = useCallback(async (): Promise<Session> => {
    const current = await sessionSource.current();
    if (!current) throw new Error('Войдите в приложение снова');
    return current;
  }, []);
  const reload = useCallback(async () => {
    if (!manager) return;
    const current = await session();
    setStaff(await fetchStaff(current.base, current.token));
  }, [manager, session]);
  useEffect(() => { void reload().catch(e => setError(asText((e as Error).message) || 'Нет связи с сервером. Проверьте интернет.')); }, [reload, base]);

  // `busy` state updates only after a re-render; the ref stops a fast double tap from creating two invitations.
  const runLock = useRef(false);
  async function run(action: (current: Session) => Promise<string | void>, refresh = true, memberId: number | null = null) {
    if (busy || runLock.current) return;
    runLock.current = true;
    setBusy(true); setError(''); setNotice(''); setScope(memberId);
    try {
      const done = await action(await session());
      if (refresh) { await reload(); await onChanged(); }
      if (done) { setNotice(done); toast(done); }
    } catch (e) { const message = asText((e as Error).message) || 'Не получилось. Проверьте интернет и попробуйте ещё раз.'; setError(message); toast(message); }
    finally { runLock.current = false; setBusy(false); }
  }
  /**
   * 0.8.1 coach assignment: the commands are saved on the phone first (they show at once through the projected
   * staffGrants, also offline), then sent with a sync; the staff list is reloaded when there is a connection.
   */
  async function assign(drafts: CommandDraft[], done: string, memberId: number | null) {
    if (!onCommand || busy || runLock.current) return;
    runLock.current = true;
    setBusy(true); setError(''); setNotice(''); setScope(memberId);
    try {
      for (const draft of drafts) await onCommand(draft.type, draft.payload);
      await onChanged();
      await reload().catch(() => undefined);
      if (done) { setNotice(done); toast(done); }
    } catch (e) { const message = asText((e as Error).message) || 'Не получилось. Проверьте интернет и попробуйте ещё раз.'; setError(message); toast(message); }
    finally { runLock.current = false; setBusy(false); }
  }

  const button = (title: string, onPress: () => void, options: { disabled?: boolean; kind?: 'primary' | 'outline' | 'danger'; label?: string; testID?: string } = {}) => {
    const kind = options.kind || 'primary';
    const disabled = busy || !!options.disabled;
    return <Pressable testID={options.testID} accessibilityRole="button" accessibilityLabel={options.label || title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[s.button, kind === 'primary' ? { backgroundColor: accent } : kind === 'danger' ? s.danger : [s.outline, { borderColor: link }], disabled && s.disabled]}>
      <Text style={[s.buttonText, { color: kind === 'primary' ? onAccent : kind === 'danger' ? colors.danger : link }]}>{title}</Text>
    </Pressable>;
  };
  const chip = (key: string, title: string, chosen: boolean, onPress: () => void, testID?: string) => <Pressable key={key} testID={testID} accessibilityRole="button" accessibilityState={{ selected: chosen }} onPress={onPress} style={[s.chip, chosen && { backgroundColor: accent, borderColor: accent }]}><Text style={[s.chipText, chosen && { color: onAccent }]}>{title}</Text></Pressable>;
  const input = (label: string, value: string, onChange: (value: string) => void, options: { email?: boolean } = {}) => <View style={s.field}><Text style={s.label}>{label}</Text><TextInput accessibilityLabel={label} style={s.input} value={value} onChangeText={onChange} autoCapitalize={options.email ? 'none' : 'words'} keyboardType={options.email ? 'email-address' : 'default'} autoCorrect={false} /></View>;

  function invite() {
    const fullName = inviteName.trim();
    const email = inviteEmail.trim();
    const chosenRole = role === 'federation_admin' ? inviteRole : 'coach';
    void run(async current => {
      const result = await createInvite(current.base, current.token, fullName, email, chosenRole);
      const message = inviteShareMessage({ base: current.base, fullName, email, code: result.token, expiresInHours: result.expiresInHours, role: chosenRole });
      setInviteMessage(message); setInviteName(''); setInviteEmail('');
      try { await shareText(message); } catch { /* The message stays on screen to copy. */ }
      return 'Приглашение создано. Отправьте сообщение сотруднику.';
    });
  }
  function revoke(member: StaffMember, group: Entity) {
    void confirm('Убрать доступ?', `${member.fullName} больше не увидит группу «${entityName(group)}». Отметки посещений сохранятся.`, 'Убрать').then(ok => {
      if (!ok) return;
      const done = `Доступ к группе «${entityName(group)}» убран.`;
      if (onCommand) void assign([coachGroupCommand(targetOf(member), asText(group.id), false)], done, member.id);
      else void run(async current => { await revokeStaffGroup(current.base, current.token, member.id, asText(group.id)); return done; }, true, member.id);
    });
  }
  const targetOf = (member: Pick<StaffMember, 'id' | 'fullName' | 'email' | 'role'>): CoachTarget => ({ id: member.id, fullName: member.fullName || member.email, role: member.role });
  function grantGroup(member: StaffMember, group: Entity) {
    const done = `Доступ к группе «${entityName(group)}» выдан.`;
    if (onCommand) void assign([coachGroupCommand(targetOf(member), asText(group.id), true)], done, member.id);
    else void run(async current => { await grantStaffGroup(current.base, current.token, member.id, asText(group.id)); return done; }, true, member.id);
  }
  function grantHall(member: StaffMember, hall: Entity, hallGroups: Entity[], granted: (group: Entity) => boolean) {
    if (onCommand) {
      const missing = hallGroups.filter(group => !granted(group));
      void assign(missing.map(group => coachGroupCommand(targetOf(member), asText(group.id), true)), missing.length ? `Добавлено групп: ${missing.length}.` : 'Все группы зала уже были доступны.', member.id);
    } else void run(async current => {
      const count = await grantStaffPoint(current.base, current.token, member.id, asText(hall.id));
      return count ? `Добавлено групп: ${count}.` : 'Все группы зала уже были доступны.';
    }, true, member.id);
  }
  function setClubCoach(member: StaffMember, club: Entity, coach: boolean) {
    const send = () => void assign([coachClubCommand(targetOf(member), asText(club.id), coach)],
      coach ? `${member.fullName || member.email} — тренер всех групп клуба «${entityName(club)}».` : `${member.fullName || member.email} больше не тренер групп клуба «${entityName(club)}».`, member.id);
    if (coach) send();
    else void confirm('Снять со всех групп клуба?', `${member.fullName || member.email} больше не будет тренером групп клуба «${entityName(club)}». Отметки посещений сохранятся.`, 'Снять').then(ok => { if (ok) send(); });
  }
  /** 0.8.5: the administrator takes a club away from its leader (coach.club.set with assigned: false), also offline. */
  function removeLeader(member: StaffMember, club: Entity) {
    const name = member.fullName || member.email;
    void confirm('Снять руководителя клуба?', `${name} больше не будет руководителем клуба «${entityName(club)}». Отметки посещений и оплаты сохранятся. Назначить снова можно в любой момент.`, 'Снять').then(ok => {
      if (ok) void assign([leaderClubRemoval(targetOf(member), asText(club.id))], `${name} больше не руководитель клуба «${entityName(club)}».`, member.id);
    });
  }
  function toggleActive(member: StaffMember) {
    const next = !member.active;
    void confirm(next ? 'Включить сотрудника?' : 'Отключить сотрудника?', next ? `${member.fullName} снова сможет входить в приложение.` : `${member.fullName} не сможет входить в приложение. Данные и отметки сохранятся, включить можно снова.`, next ? 'Включить' : 'Отключить').then(ok => {
      if (ok) void run(async current => { await setStaffActive(current.base, current.token, member.id, next); return next ? 'Сотрудник включён.' : 'Сотрудник отключён.'; }, true, member.id);
    });
  }

  /** 0.8.x full name (administrator; a club leader for his coaches and himself) and e-mail (administrator), online. */
  function profileEditor(member: StaffMember) {
    const rights = staffEditRights({ role, id: staffId }, member);
    if (!rights.name && !rights.email) return null;
    if (editId !== member.id) return button(rights.email ? 'Изменить ФИО и почту' : 'Изменить ФИО', () => { setEditId(member.id); setEditName(member.fullName); setEditEmail(member.email); setError(''); setNotice(''); setScope(member.id); },
      { kind: 'outline', testID: `staff-edit-${member.id}` });
    const draft = staffEditDraft(member, { fullName: editName, email: editEmail }, rights);
    return <View style={s.panel}>
      {input('ФИО', editName, setEditName)}
      {rights.email ? <>
        {input('Электронная почта', editEmail, setEditEmail, { email: true })}
        <Text style={s.help}>Почта — это вход в приложение: на неё приходят коды подтверждения. Сообщите сотруднику новую почту.</Text>
      </> : <Text style={s.help}>Почту сотрудника меняет администратор федерации.</Text>}
      {button(busy ? 'Сохраняем…' : 'Сохранить', () => {
        if (!draft.ok) { setError(draft.error); setScope(member.id); return; }
        void run(async current => { await updateStaff(current.base, current.token, member.id, draft.changes); setEditId(null); return 'Данные сотрудника сохранены.'; }, true, member.id);
      }, { disabled: !draft.ok, testID: `staff-edit-save-${member.id}` })}
      {button('Отмена', () => setEditId(null), { kind: 'outline' })}
    </View>;
  }

  function details(member: StaffMember) {
    const selectedPoint = points.some(p => sameId(p.id, pointId)) ? pointId : asText(points[0]?.id);
    const hallGroups = groups.filter(g => sameId(g.pointId, selectedPoint));
    const hall = points.find(p => sameId(p.id, selectedPoint));
    const groupIds = onCommand ? memberGroupIds(member, collections) : member.groupIds;
    const granted = (group: Entity) => groupIds.some(id => sameId(id, group.id));
    const allGranted = hallGroups.length > 0 && hallGroups.every(granted);
    const self = staffId !== undefined && sameId(staffId, member.id);
    return <View style={s.details}>
      {profileEditor(member)}
      {(onCommand ? canCoach(member) : canReceiveGrants(member)) ? <>
        {onCommand && clubs.length ? <>
          <Text style={s.label}>Тренер клуба</Text>
          <Text style={s.help}>Назначает тренером всех действующих групп клуба. Права сотрудника не меняются{member.role === 'coach' ? '' : ', в лимит тренеров тарифа он не входит'}.</Text>
          {clubs.map(club => {
            const state = clubCoachState(collections, member.id, club.id);
            return <View key={asText(club.id)} style={s.groupRow}>
              <View style={{ flex: 1 }}><Text style={s.body}>{entityName(club)}</Text><Text style={s.help}>{state.total ? `Тренер ${state.coached} из ${state.total} гр.` : 'В клубе нет групп'}</Text></View>
              {state.coached ? button('Снять', () => setClubCoach(member, club, false), { kind: 'danger', label: `Снять со всех групп клуба ${entityName(club)}`, testID: `staff-uncoach-club-${asText(club.id)}` }) : null}
              {state.total && state.coached < state.total ? button('Все группы', () => setClubCoach(member, club, true), { kind: 'outline', label: `Назначить тренером всех групп клуба ${entityName(club)}`, testID: `staff-coach-club-${asText(club.id)}` }) : null}
            </View>;
          })}
        </> : null}
        <Text style={s.label}>Зал</Text>
        {points.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.chips}>{points.map(p => chip(asText(p.id), entityName(p), sameId(p.id, selectedPoint), () => setPointId(asText(p.id)), `staff-hall-${asText(p.id)}`))}</ScrollView> : <Text style={s.help}>Залов пока нет. Создайте зал в «Ещё → Настройка клубов и залов».</Text>}
        {hall ? button(allGranted ? 'Тренер всех групп зала' : `Назначить тренером всех групп зала (${hallGroups.length} гр.)`, () => grantHall(member, hall, hallGroups, granted),
          { disabled: allGranted || !hallGroups.length, testID: 'staff-grant-hall' }) : null}
        {scope === member.id ? feedback() : null}
        {/* 0.8.5: a grant on a group means «тренер группы», so it is called that (was «Дать доступ / Есть доступ»). */}
        {hallGroups.map(group => <View key={asText(group.id)} style={s.groupRow}>
          <View style={{ flex: 1 }}><Text style={s.body}>{entityName(group)}</Text><Text style={s.help}>{granted(group) ? 'Тренер группы: назначен' : 'Тренер группы: не назначен'}</Text></View>
          {granted(group)
            ? button('Снять', () => revoke(member, group), { kind: 'danger', label: `Снять тренера с группы ${entityName(group)}`, testID: `staff-revoke-group-${asText(group.id)}` })
            : button('Назначить', () => grantGroup(member, group), { kind: 'outline', label: `Назначить тренером группы ${entityName(group)}`, testID: `staff-grant-group-${asText(group.id)}` })}
        </View>)}
        {hall && !hallGroups.length ? <Text style={s.help}>В этом зале нет групп.</Text> : null}
        {role === 'federation_admin' && member.role === 'club_leader' ? <>
          <Text style={s.label}>Клубы руководителя</Text>
          {clubs.map(club => {
            const leads = member.clubIds.some(id => sameId(id, club.id));
            // 0.8.5: a removal saved offline waits for the sync (the club list of the leader comes from the server).
            const removing = leads && pendingLeaderRemoval(pending, member.id, club.id);
            return <View key={asText(club.id)} style={s.groupRow}>
              <View style={{ flex: 1 }}><Text style={s.body}>{entityName(club)}</Text>
                {leads ? <Text testID={`staff-leader-club-state-${asText(club.id)}`} style={s.help}>{removing ? 'Руководитель клуба: снимается · ждёт отправки' : 'Руководитель клуба: назначен'}</Text> : null}</View>
              {leads ? !removing && onCommand ? button('Снять', () => removeLeader(member, club), { kind: 'danger', label: `Снять руководителя с клуба ${entityName(club)}`, testID: `staff-unlead-club-${asText(club.id)}` }) : null
                : button('Назначить', () => void run(async current => { await grantClub(current.base, current.token, member.id, asText(club.id)); return `Доступ к клубу «${entityName(club)}» выдан.`; }, true, member.id), { kind: 'outline', label: `Назначить руководителем клуба ${entityName(club)}` })}
            </View>;
          })}
        </> : null}
      </> : <Text style={s.help}>{member.active ? 'Доступ к группам выдаётся только тренерам и руководителям клубов.' : 'Сотрудник отключён. Включите его, чтобы назначить тренером.'}</Text>}
      {role === 'federation_admin' && !self && member.role !== 'federation_admin' ? button(member.active ? 'Отключить сотрудника' : 'Включить сотрудника', () => toggleActive(member), { kind: member.active ? 'danger' : 'outline' }) : null}
    </View>;
  }

  function person(member: StaffMember) {
    const halls = staffHalls({ groupIds: onCommand ? memberGroupIds(member, collections) : member.groupIds }, collections);
    const leaderClubs = leaderClubNames(member, collections);
    const coachOf = halls.map(hall => `${entityName(hall.point)}: ${hall.wholeHall ? 'все группы' : hall.groups.map(entityName).join(', ')}`);
    const open = openId === member.id;
    return <View key={member.id} style={[s.card, open && { borderColor: link }]}>
      <Pressable testID={`staff-member-${member.id}`} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${member.fullName}, ${roleLabel(member.role)}. ${open ? 'Свернуть' : 'Изменить доступ'}`} onPress={() => setOpenId(open ? null : member.id)} style={s.cardHead}>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{member.fullName || member.email}</Text>
          <Text style={s.help}>{roleLabel(member.role)} · {member.email}</Text>
        </View>
        <Text style={[s.badge, member.active ? s.badgeOn : s.badgeOff]}>{member.active ? 'Активен' : 'Отключён'}</Text>
      </Pressable>
      {member.role === 'federation_admin' ? <>
        <Text style={s.help}>Видит все клубы и группы.</Text>
        {coachOf.map(line => <Text key={line} style={s.body}>Тренер · {line}</Text>)}
      </> : <>
        {leaderClubs ? <Text style={s.body}>Весь клуб: {leaderClubs}</Text> : null}
        {halls.length ? halls.map(hall => <Text key={asText(hall.point.id)} style={s.body}>{entityName(hall.point)}: {hall.wholeHall ? 'все группы' : hall.groups.map(entityName).join(', ')}</Text>)
          : leaderClubs ? null : <Text style={s.help}>Группы не назначены.</Text>}
      </>}
      {open ? details(member) : <Text style={[s.more, { color: link }]}>Нажмите, чтобы изменить доступ</Text>}
    </View>;
  }

  /** Result of the last action: green notice or red error. Drawn in the card it came from, or at the top for page-wide actions. */
  function feedback() {
    return <>
      {notice ? <Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text> : null}
      {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
    </>;
  }

  const visibleStaff = (staff || []).filter(member => showInactive || member.active);
  // 0.8.1: the signed-in administrator / leader can make themself a coach of a group, also offline.
  const selfTarget: CoachTarget | null = manager && onCommand && staffId !== undefined ? { id: staffId, fullName: staffName || 'Я', role } : null;
  // Group coaches with the queued assignments applied (the loaded list is the server's state before them).
  const coachList = staff && onCommand ? staff.map(member => ({ ...member, groupIds: memberGroupIds(member, collections) })) : staff || undefined;
  const inactiveCount = (staff || []).filter(member => !member.active).length;
  // 0.8.5: the administrator invites coaches and club leaders alike; a club leader invites only coaches.
  const inviteTitle = role === 'federation_admin' ? 'Пригласить сотрудника' : 'Пригласить тренера';

  return <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
    <ScreenHeader title="Тренеры и доступ" purpose={manager ? 'Кто работает в клубе и какие залы и группы ему доступны.' : 'Тренеры ваших групп.'} onBack={onBack} />

    {manager ? <>
      {button(inviting ? 'Скрыть приглашение' : inviteTitle, () => setInviting(value => !value), { kind: inviting ? 'outline' : 'primary' })}
      {inviting ? <View style={s.panel}>
        <Text style={s.help}>Сотрудник получит сообщение с кодом и пошаговой инструкцией.</Text>
        {input('ФИО', inviteName, setInviteName)}
        {input('Электронная почта', inviteEmail, setInviteEmail, { email: true })}
        {role === 'federation_admin' ? <><Text style={s.label}>Роль</Text><View style={s.row}>{chip('coach', 'Тренер', inviteRole === 'coach', () => setInviteRole('coach'))}{chip('club_leader', 'Руководитель клуба', inviteRole === 'club_leader', () => setInviteRole('club_leader'))}</View></> : <Text style={s.help}>Руководитель клуба может приглашать только тренеров.</Text>}
        {button('Создать приглашение и отправить', invite, { disabled: inviteName.trim().length < 2 || !EMAIL_PATTERN.test(inviteEmail.trim()) })}
        {inviteMessage ? <View style={s.message}>
          <Text style={s.label}>Сообщение для сотрудника</Text>
          <Text selectable style={s.body}>{inviteMessage}</Text>
          {button('Отправить ещё раз', () => void shareText(inviteMessage).catch(() => undefined), { kind: 'outline' })}
          <Text style={s.help}>Когда сотрудник примет приглашение, нажмите «Обновить список» и выдайте ему зал или группу.</Text>
        </View> : null}
      </View> : null}

      <View style={s.row}>{chip('people', 'Сотрудники', mode === 'people', () => setMode('people'))}{chip('groups', 'По группам', mode === 'groups', () => setMode('groups'))}</View>
      {button(busy ? 'Обновляем…' : 'Обновить список', () => void run(async () => undefined), { kind: 'outline' })}
    </> : null}

    {scope === null ? feedback() : null}

    {manager && mode === 'people' ? <>
      {staff === null && !error ? <Text style={s.help}>Загружаем список…</Text> : null}
      {staff !== null && !visibleStaff.length ? <View style={s.empty}><Text style={s.name}>Сотрудников пока нет</Text><Text style={s.help}>Нажмите «{inviteTitle}», чтобы добавить первого.</Text></View> : null}
      {visibleStaff.map(person)}
      {inactiveCount ? button(showInactive ? 'Скрыть отключённых' : `Показать отключённых (${inactiveCount})`, () => setShowInactive(value => !value), { kind: 'outline' }) : null}
    </> : null}

    {!manager || mode === 'groups' ? <>
      {!groups.length ? <View style={s.empty}><Text style={s.name}>Групп пока нет</Text><Text style={s.help}>{manager ? 'Создайте зал и группу в «Ещё → Настройка клубов и залов».' : 'Руководитель клуба назначит вам группы.'}</Text></View> : null}
      {points.map(point => {
        const hallGroups = groups.filter(g => sameId(g.pointId, point.id));
        if (!hallGroups.length) return null;
        return <View key={asText(point.id)} style={s.card}>
          <Text style={s.name}>{entityName(point)}</Text>
          {hallGroups.map(group => {
            const mine = selfTarget ? isGroupCoach(collections, selfTarget.id, group.id) : false;
            return <View key={asText(group.id)} style={s.hallGroup}><Text style={s.body}>{entityName(group)}</Text><GroupCoaches groupId={asText(group.id)} collections={collections} staff={coachList} />
              {selfTarget ? button(mine ? 'Снять себя с группы' : 'Я тренер этой группы', () => {
                const send = () => void assign([coachGroupCommand(selfTarget, asText(group.id), !mine)], mine ? `Вы больше не тренер группы «${entityName(group)}».` : `Вы — тренер группы «${entityName(group)}».`, null);
                if (mine) void confirm('Снять себя с группы?', `Вы больше не будете тренером группы «${entityName(group)}». Отметки посещений сохранятся.`, 'Снять').then(ok => { if (ok) send(); });
                else send();
              }, { kind: mine ? 'danger' : 'outline', label: `${mine ? 'Снять себя с группы' : 'Назначить себя тренером группы'} ${entityName(group)}`, testID: `staff-self-coach-${asText(group.id)}` }) : null}
            </View>;
          })}
        </View>;
      })}
    </> : null}
  </ScrollView>;
}

const useStyles = makeStyles(({ colors }) => ({
  page: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: 48 },
  label: { color: colors.ink, fontSize: type.small, fontWeight: '700', marginTop: 12, marginBottom: 4 },
  body: { color: colors.ink, fontSize: type.body, lineHeight: 22 },
  help: { color: colors.muted, fontSize: type.small, lineHeight: 20 },
  field: { marginTop: 4 },
  input: { borderWidth: 1.5, borderColor: colors.lineStrong, borderRadius: radius.s, minHeight: touch + 4, paddingHorizontal: 14, fontSize: type.body, color: colors.ink, backgroundColor: colors.card },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  chips: { marginVertical: 6, flexGrow: 0 },
  chip: { minHeight: touch, justifyContent: 'center', borderWidth: 1.5, borderColor: colors.lineStrong, backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: 16, marginRight: 8 },
  chipText: { color: colors.ink, fontSize: type.body, fontWeight: '600' },
  button: { minHeight: touch, borderRadius: radius.m, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10, marginVertical: 5 },
  buttonText: { fontSize: type.body, fontWeight: '700', textAlign: 'center' },
  outline: { borderWidth: 1.5, backgroundColor: colors.card },
  danger: { borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.dangerBg },
  disabled: { opacity: .45 },
  panel: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.l, padding: space.l, marginVertical: 6 },
  message: { backgroundColor: colors.page, borderRadius: radius.s, padding: 12, marginTop: 10 },
  card: { borderWidth: 1, borderColor: colors.line, borderRadius: radius.l, padding: space.l, marginTop: 10, backgroundColor: colors.card },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: touch },
  name: { color: colors.ink, fontSize: type.lead, fontWeight: '800' },
  badge: { fontSize: type.caption, fontWeight: '700', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, overflow: 'hidden' },
  badgeOn: { backgroundColor: colors.successBg, color: colors.success },
  badgeOff: { backgroundColor: colors.page, color: colors.muted },
  more: { fontSize: type.small, fontWeight: '700', marginTop: 8 },
  details: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 10, paddingTop: 6 },
  groupRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderBottomColor: colors.line, paddingVertical: 6 },
  hallGroup: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: 8, paddingTop: 8 },
  groupCoaches: { marginTop: 2 },
  empty: { backgroundColor: colors.card, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, borderRadius: radius.m, padding: 18, marginTop: 12 },
  notice: { backgroundColor: colors.successBg, color: colors.success, fontSize: type.body, padding: 12, borderRadius: radius.s, marginTop: 10 },
  error: { backgroundColor: colors.dangerBg, color: colors.danger, fontSize: type.body, padding: 12, borderRadius: radius.s, marginTop: 10 },
}));
