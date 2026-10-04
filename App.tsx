import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { acceptInvite, guardianLinkCode, inviteGuardian, login, normalizeServerUrl, refreshToken } from './src/api';
import { OrganizationSetup } from './src/OrganizationSetup';
import { EventBilling } from './src/EventBilling';
import { EventTools, PeriodReports } from './src/EventTools';
import { cleanupReportCache } from './src/reports';
import { FederationThemeSettings } from './src/FederationTheme';
import { checkPin, clearAccount, getMeta, getSession, hasPin, openLocal, readProfile, savePin, saveProfile, saveSession } from './src/local';
import { localIdFor, pendingAttendanceFor } from './src/offlineQueue';
import { acceptBootstrap, AppData, bootstrap, discardConflict, loadData, newCommand, queueCommand, retryConflict, synchronize } from './src/sync';
import { asText, Entity, entityName, sameId, Tab } from './src/types';
import { foregroundOn, readableAccent } from './src/theme';

const ink = '#15293B';
const muted = '#667887';
const surface = '#F3F6F8';
const fallbackAccent = '#0A6580';
const money = (v: unknown) => `${Number(v || 0).toLocaleString('ru-RU')} ₽`;
const date = (v: unknown) => { const d = new Date(asText(v)); return Number.isNaN(d.getTime()) ? asText(v) : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }); };
const time = (v: unknown) => { const d = new Date(asText(v)); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
const id = (e: Entity) => asText(e.id);

type ButtonProps = { title: string; onPress: () => void; accent?: string; kind?: 'solid' | 'quiet' | 'outline'; disabled?: boolean };
function Button({ title, onPress, accent = fallbackAccent, kind = 'solid', disabled }: ButtonProps) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.button, kind === 'solid' ? { backgroundColor: accent } : kind === 'outline' ? { borderColor: accent, borderWidth: 1 } : undefined, pressed && { opacity: .75 }, disabled && { opacity: .45 }]}><Text style={[styles.buttonText, { color: kind === 'solid' ? foregroundOn(accent) : readableAccent(accent) }]}>{title}</Text></Pressable>;
}
function Field({ label, value, onChangeText, placeholder, secureTextEntry, keyboardType, multiline }: { label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; secureTextEntry?: boolean; keyboardType?: 'default' | 'email-address' | 'numeric' | 'decimal-pad'; multiline?: boolean }) {
  return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text><TextInput style={[styles.input, multiline && { minHeight: 88, textAlignVertical: 'top' }]} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#92A0AA" secureTextEntry={secureTextEntry} keyboardType={keyboardType} autoCapitalize={keyboardType === 'email-address' ? 'none' : 'sentences'} multiline={multiline} /></View>;
}
function Empty({ title, detail }: { title: string; detail: string }) { return <View style={styles.empty}><Text style={styles.emptyTitle}>{title}</Text><Text style={styles.emptyDetail}>{detail}</Text></View>; }
function Row({ title, subtitle, right, onPress, selected }: { title: string; subtitle?: string; right?: string; onPress?: () => void; selected?: boolean }) {
  return <Pressable onPress={onPress} disabled={!onPress} style={[styles.row, selected && styles.rowSelected]}><View style={{ flex: 1 }}><Text style={styles.rowTitle}>{title}</Text>{subtitle ? <Text style={styles.rowSub}>{subtitle}</Text> : null}</View>{right ? <Text style={styles.rowRight}>{right}</Text> : null}</Pressable>;
}

export default function App() {
  const [phase, setPhase] = useState<'loading' | 'connect' | 'login' | 'invite' | 'pin' | 'setupPin' | 'ready'>('loading');
  const [serverInput, setServerInput] = useState('');
  const [server, setServer] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [pin, setPin] = useState('');
  const [scanner, setScanner] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [data, setData] = useState<AppData | null>(null);
  const [tab, setTab] = useState<Tab>('today');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  const [form, setForm] = useState<'athlete' | 'family' | 'lesson' | 'individualLesson' | 'competition' | 'camp' | 'performance' | 'result' | 'settlement' | null>(null);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [selectedLesson, setSelectedLesson] = useState('');
  const [selectedCompetition, setSelectedCompetition] = useState('');
  const [selectedCamp, setSelectedCamp] = useState('');
  const [athleteName, setAthleteName] = useState('');
  const [athleteBirth, setAthleteBirth] = useState('');
  const [athleteFamily, setAthleteFamily] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [familyPhone, setFamilyPhone] = useState('');
  const [lessonStart, setLessonStart] = useState('');
  const [lessonEnd, setLessonEnd] = useState('');
  const [individualAthlete, setIndividualAthlete] = useState('');
  const [eventName, setEventName] = useState('');
  const [eventStart, setEventStart] = useState('');
  const [eventEnd, setEventEnd] = useState('');
  const [eventPlace, setEventPlace] = useState('');
  const [eventCapacity, setEventCapacity] = useState('');
  const [performanceEntry, setPerformanceEntry] = useState('');
  const [performanceId, setPerformanceId] = useState('');
  const [discipline, setDiscipline] = useState('tul');
  const [category, setCategory] = useState('');
  const [dojang, setDojang] = useState('');
  const [placing, setPlacing] = useState('');
  const [award, setAward] = useState('');
  const [settlementCharge, setSettlementCharge] = useState('');
  const [settlementAmount, setSettlementAmount] = useState('');
  const [settlementMethod, setSettlementMethod] = useState<'cash' | 'transfer'>('cash');
  const [search, setSearch] = useState('');
  const syncLock = useRef(false);

  const accent = /^#[0-9a-fA-F]{6}$/.test(data?.federation.primaryColor || '') ? data!.federation.primaryColor! : fallbackAccent;
  const secondary = /^#[0-9a-fA-F]{6}$/.test(data?.federation.secondaryColor || '') ? data!.federation.secondaryColor! : '#E8B44B';
  const collections = data?.collections || {};
  const groups = collections.groups || [];
  const athletes = collections.athletes || [];
  const lessons = collections.lessons || [];
  const attendance = collections.attendance || [];
  const memberships = collections.memberships || [];
  const competitions = (collections.events || []).filter(e => e.type === 'competition');
  const applications = collections.eventEntries || [];
  const performances = collections.performances || [];
  const charges = collections.charges || [];
  const camps = (collections.events || []).filter(e => e.type === 'camp');

  useEffect(() => { (async () => {
    try {
      const session = await getSession();
      if (!session) { setPhase('connect'); return; }
      setServer(session.base);
      await openLocal();
      const profile = await readProfile();
      if (!profile) { setPhase('login'); return; }
      setData(await loadData(profile.federation, profile.staff));
      setPhase(await hasPin() ? 'pin' : 'setupPin');
    } catch (error) { setOnlineError(asText((error as Error).message)); setPhase('connect'); }
  })(); }, []);
  useEffect(() => { void cleanupReportCache().catch(() => {}); }, []);

  const refresh = useCallback(async (current: AppData, silent = false) => {
    if (syncLock.current) return;
    syncLock.current = true;
    const session = await getSession();
    if (!session) { syncLock.current = false; return; }
    setSyncing(true);
    try { const next = await synchronize(session.base, session.token, current); setData(next); setOnlineError(''); }
    catch (error) {
      if ((error as Error & { status?: number }).status === 401 && session.refreshToken) {
        try { const renewed = await refreshToken(session.base, session.refreshToken); await saveSession(session.base, renewed.token); setData(await synchronize(session.base, renewed.token, current)); setOnlineError(''); return; } catch (refreshError) { setOnlineError(asText((refreshError as Error).message)); }
      } else if (!silent) setOnlineError(asText((error as Error).message));
    }
    finally { setSyncing(false); syncLock.current = false; }
  }, []);
  useEffect(() => { if (phase === 'ready' && data) void refresh(data, true); }, [phase]);
  useEffect(() => {
    if (!selectedLesson.startsWith('local:') || (data?.collections.lessons || []).some(lesson => sameId(lesson.id, selectedLesson))) return;
    void getMeta(`idmap:${selectedLesson}`).then(mapped => { if (mapped) setSelectedLesson(current => current === selectedLesson ? mapped : current); });
  }, [data, selectedLesson]);

  async function connect() { try { setServer(normalizeServerUrl(serverInput)); setOnlineError(''); setPhase('login'); } catch (error) { setOnlineError(asText((error as Error).message)); } }
  async function signIn() {
    setBusy(true); setOnlineError('');
    try {
      const auth = await login(server, email.trim(), password);
      await openLocal();
      const snapshot = await bootstrap(server, auth.token);
      setData(await acceptBootstrap(snapshot));
      await saveSession(server, auth.token, auth.refreshToken);
      setPassword(''); setPhase('setupPin');
    } catch (error) { setOnlineError(asText((error as Error).message)); }
    finally { setBusy(false); }
  }
  async function activateInvite() {
    setBusy(true); setOnlineError('');
    try {
      await acceptInvite(server, inviteCode.trim(), invitePassword);
      setInviteCode(''); setInvitePassword(''); setPhase('login');
      Alert.alert('Учётная запись создана', 'Войдите с почтой из приглашения и новым паролем.');
    } catch (error) { setOnlineError(asText((error as Error).message)); }
    finally { setBusy(false); }
  }
  async function unlock() {
    try {
      if (!(await checkPin(pin))) { setOnlineError('Неверный PIN'); return; }
      setPin(''); setOnlineError(''); setPhase('ready');
    } catch (error) { setOnlineError(asText((error as Error).message)); }
  }
  async function configurePin() {
    try { await savePin(pin); setPin(''); setOnlineError(''); setPhase('ready'); }
    catch (error) { setOnlineError(asText((error as Error).message)); }
  }
  async function add(type: string, payload: Record<string, unknown>, entity?: Entity, onQueued?: (commandId: string) => void) {
    if (!data) return;
    const command = newCommand(type, payload, entity?.id, entity?.version);
    await queueCommand(command);
    onQueued?.(command.id);
    setData(await loadData(data.federation, data.staff));
    void refresh(await loadData(data.federation, data.staff), true);
  }
  const selectedGroupEntity = groups.find(g => id(g) === selectedGroup) || groups[0];
  const selectedPoint = (collections.points || []).find(p => sameId(p.id, selectedGroupEntity?.pointId));
  const selectedClubId = selectedPoint?.clubId || collections.clubs?.[0]?.id;
  const visibleLessons = lessons.filter(l => !selectedGroupEntity || sameId(l.groupId, selectedGroupEntity.id)).sort((a, b) => asText(b.startsAt).localeCompare(asText(a.startsAt)));
  const activeLesson = selectedLesson ? visibleLessons.find(l => id(l) === selectedLesson) : visibleLessons[0];
  const groupRoster = athletes.filter(a => !selectedGroupEntity || memberships.some(m => sameId(m.athleteId, a.id) && sameId(m.groupId, selectedGroupEntity.id) && m.active !== false));
  const roster = activeLesson?.kind === 'individual' ? groupRoster.filter(a => sameId(a.id, activeLesson.athleteId)) : groupRoster;
  const filteredAthletes = athletes.filter(a => entityName(a).toLowerCase().includes(search.toLowerCase()));
  const selectedEventEntity = competitions.find(c => id(c) === selectedCompetition) || competitions[0];
  const selectedCampEntity = camps.find(c => id(c) === selectedCamp) || camps[0];
  const campEntries = applications.filter(a => selectedCampEntity && sameId(a.eventId, selectedCampEntity.id));
  const eventApplications = applications.filter(a => selectedEventEntity && sameId(a.eventId, selectedEventEntity.id));
  const activeApplications = eventApplications.filter(a => {
    if (a.status !== 'verified') return false;
    if (!selectedEventEntity?.paymentRequired) return true;
    const entryCharges = charges.filter(c => sameId(c.eventEntryId, a.id) && c.status === 'open');
    return entryCharges.length > 0 && entryCharges.every(c => Number(c.paidKopecks || 0) >= Number(c.amountKopecks || 0));
  });
  const relatedPerformances = performances.filter(p => activeApplications.some(a => sameId(p.entryId, a.id)));
  const pendingAttendance = data?.outbox.filter(c => c.type === 'attendance.upsert') || [];
  const presentFor = (athlete: Entity) => {
    const pending = pendingAttendanceFor(pendingAttendance, activeLesson?.id, athlete.id, local => data?.idMappings?.[local] || null);
    if (pending !== null) return pending;
    return attendance.find(a => sameId(a.athleteId, athlete.id) && sameId(a.lessonId, activeLesson?.id))?.present === true;
  };
  const attendanceVersionFor = (athlete: Entity) => attendance.find(a => sameId(a.athleteId, athlete.id) && sameId(a.lessonId, activeLesson?.id));
  function startScanner() { setScanner(true); if (!cameraPermission?.granted) void requestCameraPermission(); }
  async function signOut() { await clearAccount(); setData(null); setServer(''); setServerInput(''); setTab('today'); setPhase('connect'); }
  async function showLinkCode(familyId: string | number) {
    const session = await getSession();
    if (!session) return;
    try { const result = await guardianLinkCode(session.base, session.token, familyId); Alert.alert('Код для родителя', `Попросите родителя написать в сообщения сообщества VK: КОД ${result.code}\nКод действует 15 минут.`); }
    catch (error) { Alert.alert('Не удалось создать код', asText((error as Error).message)); }
  }
  async function invite(entry: Entity) {
    const session = await getSession();
    if (!session) return;
    try { const results = await inviteGuardian(session.base, session.token, entry.id); Alert.alert(results.every(r => r.status === 'sent') ? 'Приглашение отправлено' : 'Проверьте доставку', results.map(r => r.error || r.status).join('\n')); }
    catch (error) { Alert.alert('Не удалось отправить приглашение', asText((error as Error).message)); }
  }

  if (phase === 'loading') return <View style={styles.loading}><ActivityIndicator color={fallbackAccent} size="large" /><Text style={styles.emptyDetail}>Открываем защищённые данные…</Text></View>;
  if (phase === 'invite') return <KeyboardAvoidingView style={styles.auth} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled"><Text style={styles.authTitle}>Принять приглашение</Text><Text style={styles.authLead}>{server}. Введите одноразовый код, полученный от администратора, и придумайте пароль от 10 символов.</Text><Field label="Код приглашения" value={inviteCode} onChangeText={setInviteCode} /><Field label="Новый пароль" value={invitePassword} onChangeText={setInvitePassword} secureTextEntry /><Button title={busy ? 'Создаём учётную запись…' : 'Создать учётную запись'} onPress={() => void activateInvite()} disabled={busy || inviteCode.trim().length !== 64 || invitePassword.length < 10} /><Button title="Назад ко входу" kind="quiet" onPress={() => { setInvitePassword(''); setPhase('login'); }} />{onlineError ? <Text style={styles.error}>{onlineError}</Text> : null}</ScrollView></KeyboardAvoidingView>;
  if (phase !== 'ready') return <KeyboardAvoidingView style={styles.auth} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ExpoStatusBar style="dark" /><ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled"><View style={[styles.brandMark, { backgroundColor: fallbackAccent }]}><Text style={styles.brandMarkText}>ТКД</Text></View><Text style={styles.authTitle}>{phase === 'connect' ? 'Подключить федерацию' : phase === 'login' ? 'Вход сотрудника' : phase === 'pin' ? 'Добро пожаловать' : 'Создайте PIN'}</Text><Text style={styles.authLead}>{phase === 'connect' ? 'Сканируйте приглашение или введите адрес сервера вашей федерации.' : phase === 'login' ? server : phase === 'pin' ? 'Введите PIN для доступа к данным без интернета.' : 'От 4 до 8 цифр. PIN потребуется при следующем запуске, даже без сети.'}</Text>{phase === 'connect' ? <><Field label="Адрес сервера" value={serverInput} onChangeText={setServerInput} placeholder="https://example.org" /><Button title="Продолжить" onPress={connect} /><Button title="Сканировать QR-код" kind="outline" onPress={startScanner} /></> : phase === 'login' ? <><Field label="Электронная почта" value={email} onChangeText={setEmail} keyboardType="email-address" /><Field label="Пароль" value={password} onChangeText={setPassword} secureTextEntry /><Button title={busy ? 'Входим…' : 'Войти'} onPress={() => void signIn()} disabled={busy} /><Button title="Принять приглашение" kind="outline" onPress={() => { setOnlineError(''); setPhase('invite'); }} /><Button title="Другой сервер" kind="quiet" onPress={() => setPhase('connect')} /></> : <><Field label="PIN" value={pin} onChangeText={setPin} keyboardType="numeric" secureTextEntry /><Button title={phase === 'pin' ? 'Открыть' : 'Сохранить PIN'} onPress={() => void (phase === 'pin' ? unlock() : configurePin())} /><Button title="Сменить федерацию и удалить данные устройства" kind="quiet" onPress={() => Alert.alert('Удалить локальные данные?', 'Данные, которые ещё не синхронизированы, будут потеряны.', [{ text: 'Отмена' }, { text: 'Удалить', style: 'destructive', onPress: () => void signOut() }])} /></>}{onlineError ? <Text style={styles.error}>{onlineError}</Text> : null}</ScrollView><Modal visible={scanner} animationType="slide" onRequestClose={() => setScanner(false)}><View style={{ flex: 1, backgroundColor: ink }}><View style={{ padding: 28, paddingTop: 70 }}><Text style={{ color: '#fff', fontSize: 24, fontWeight: '700' }}>QR-код федерации</Text><Text style={{ color: '#D1E0E8', marginTop: 8 }}>Наведите камеру на код приглашения.</Text></View>{cameraPermission?.granted ? <CameraView style={{ flex: 1 }} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data: value }) => { setServerInput(value); setScanner(false); try { setServer(normalizeServerUrl(value)); setPhase('login'); setOnlineError(''); } catch (error) { setOnlineError(asText((error as Error).message)); } }} /> : <Empty title="Нет доступа к камере" detail="Разрешите доступ к камере в настройках устройства или введите адрес вручную." />}<Button title="Закрыть" onPress={() => setScanner(false)} /></View></Modal></KeyboardAvoidingView>;

  return <View style={styles.app}><ExpoStatusBar style="dark" /><View style={styles.header}><View style={{ flex: 1 }}><Text style={styles.headerBrand}>{data?.federation.name || 'Федерация'}</Text><Text style={styles.headerSub}>{data?.staff.fullName} · {syncing ? 'Синхронизация…' : (data?.outbox.length || 0) ? `Ожидают отправки: ${data?.outbox.length}` : 'Данные сохранены'}</Text></View>{data?.federation.logoUrl ? <Image source={{ uri: data.federation.logoUrl }} style={styles.logo} /> : <View style={[styles.logo, { backgroundColor: accent }]}><Text style={{ color: foregroundOn(accent), fontWeight: '800' }}>ТКД</Text></View>}</View>{onlineError ? <Pressable onPress={() => data && void refresh(data)} style={styles.offlineBanner}><Text style={styles.offlineText}>Нет связи с сервером: {onlineError}. Нажмите, чтобы повторить.</Text></Pressable> : null}<ScrollView style={{ flex: 1 }} contentContainerStyle={styles.page} refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => data && void refresh(data)} tintColor={accent} />} keyboardShouldPersistTaps="handled">
    {tab === 'today' ? <><Text style={styles.pageTitle}>Занятия</Text><Text style={styles.pageLead}>Выберите группу и занятие, затем отметьте присутствующих.</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>{groups.map(g => <Pressable key={id(g)} onPress={() => { setSelectedGroup(id(g)); setSelectedLesson(''); }} style={[styles.chip, sameId(selectedGroupEntity?.id, g.id) && { backgroundColor: accent, borderColor: accent }]}><Text style={[styles.chipText, sameId(selectedGroupEntity?.id, g.id) && { color: foregroundOn(accent) }]}>{entityName(g)}</Text></Pressable>)}</ScrollView>{groups.length === 0 ? <Empty title="Нет доступных групп" detail="Руководитель клуба может назначить вам группы. После подключения потяните экран вниз для обновления." /> : <><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Занятие</Text><View style={{ flexDirection: 'row', gap: 16 }}><Pressable onPress={() => setForm('lesson')}><Text style={[styles.link, { color: readableAccent(accent) }]}>Группа</Text></Pressable><Pressable onPress={() => setForm('individualLesson')}><Text style={[styles.link, { color: readableAccent(accent) }]}>Индивидуально</Text></Pressable></View></View>{visibleLessons.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>{visibleLessons.map(l => <Pressable key={id(l)} onPress={() => setSelectedLesson(id(l))} style={[styles.lessonChip, sameId(activeLesson?.id, l.id) && { borderColor: accent, backgroundColor: '#E5F3F7' }]}><Text style={styles.lessonDay}>{date(l.startsAt)}</Text><Text style={styles.lessonTime}>{time(l.startsAt)}</Text></Pressable>)}</ScrollView> : <Empty title="Занятий пока нет" detail="Добавьте занятие, чтобы отметить посещение." />}{activeLesson ? <><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Список группы</Text><Text style={styles.count}>{roster.length} спортсменов</Text></View>{roster.length ? roster.map(a => <Pressable key={id(a)} onPress={() => void add('attendance.upsert', { lessonId: activeLesson.id, athleteId: a.id, present: !presentFor(a) }, attendanceVersionFor(a) || { id: 'new', version: 0 })} style={styles.attendanceRow}><View style={[styles.check, presentFor(a) && { backgroundColor: accent, borderColor: accent }]}><Text style={{ color: foregroundOn(accent), fontWeight: '800' }}>{presentFor(a) ? '✓' : ''}</Text></View><View style={{ flex: 1 }}><Text style={styles.rowTitle}>{entityName(a)}</Text><Text style={styles.rowSub}>{presentFor(a) ? 'Присутствовал' : 'Не отмечен'}</Text></View></Pressable>) : <Empty title="Группа пуста" detail="Добавьте спортсменов в группу на сервере или через карточку спортсмена." />}</> : null}</>}</> : null}
    {tab === 'athletes' ? <>
      <View style={styles.sectionHeading}><Text style={styles.pageTitle}>Спортсмены</Text>{data?.staff.role !== 'coach' ? <Pressable onPress={() => setForm('athlete')}><Text style={[styles.link, { color: readableAccent(accent) }]}>Добавить</Text></Pressable> : null}</View>
      <Field label="Поиск по имени" value={search} onChangeText={setSearch} placeholder="Фамилия или имя" />
      {data?.staff.role !== 'coach' ? <Button title="Создать семью и спортсмена" kind="outline" accent={accent} onPress={() => setForm('family')} /> : null}
      {filteredAthletes.length ? filteredAthletes.map(a => <Row key={id(a)} title={entityName(a)} subtitle={[a.birthDate ? `Дата рождения: ${date(a.birthDate)}` : '', a.familyId ? `Семья № ${a.familyId}` : ''].filter(Boolean).join(' · ')} right="›" onPress={() => Alert.alert(entityName(a), `Группы: ${memberships.filter(m => sameId(m.athleteId, a.id) && m.active !== false).map(m => entityName(groups.find(g => sameId(g.id, m.groupId)) || { id: m.groupId as string })).join(', ') || 'не назначены'}`, [{ text: 'Закрыть' }, ...(a.familyId ? [{ text: 'Код VK для родителя', onPress: () => void showLinkCode(a.familyId as string) }] : [])])} />) : <Empty title="Спортсмены не найдены" detail="Измените запрос или создайте карточку спортсмена." />}
    </> : null}
    {tab === 'events' ? <>
      <View style={styles.sectionHeading}><Text style={styles.pageTitle}>Соревнования</Text><Pressable onPress={() => setForm('competition')}><Text style={[styles.link, { color: readableAccent(accent) }]}>Добавить</Text></Pressable></View>
      <Text style={styles.pageLead}>Заявки проходят ответ родителя и проверку тренера.</Text>
      {competitions.length ? <>
        {competitions.map(c => <Row key={id(c)} title={entityName(c)} subtitle={`${date(c.startsOn)}${c.location ? ` · ${c.location}` : ''}`} right="›" selected={sameId(selectedEventEntity?.id, c.id)} onPress={() => setSelectedCompetition(id(c))} />)}
        {selectedEventEntity ? <>
          <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Ожидают решения</Text><Text style={styles.count}>{eventApplications.filter(a => a.status !== 'verified').length}</Text></View>
          {eventApplications.filter(a => a.status !== 'verified').map(a => {
            const athlete = athletes.find(s => sameId(s.id, a.athleteId));
            return <View key={id(a)} style={styles.eventEntry}><Row title={athlete ? entityName(athlete) : `Спортсмен № ${a.athleteId}`} subtitle={asText(a.status)} />{a.status === 'invited' ? <Button title="Отправить приглашение VK" kind="outline" accent={accent} onPress={() => void invite(a)} /> : null}{a.status === 'guardian_confirmed' ? <Button title="Проверить заявку" accent={accent} onPress={() => void add('event.entry.verify', { entryId: a.id })} /> : null}</View>;
          })}
          <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Рабочий список</Text><Text style={styles.count}>{activeApplications.length}</Text></View>
          {activeApplications.length ? activeApplications.map(a => { const athlete = athletes.find(s => sameId(s.id, a.athleteId)); return <Row key={id(a)} title={athlete ? entityName(athlete) : `Спортсмен № ${a.athleteId}`} subtitle={`${performances.filter(p => sameId(p.entryId, a.id)).length} выступлений`} right="Добавить выступление" onPress={() => { setPerformanceEntry(id(a)); setCategory(''); setDojang(''); setForm('performance'); }} />; }) : <Empty title="Проверенных заявок нет" detail="После ответа родителя проверьте его заявку." />}
          {selectedEventEntity.paymentRequired ? <Text style={styles.formHelp}>В список входят проверенные заявки с оплаченной стоимостью соревнования. После синхронизации сервер пересчитывает состав.</Text> : null}
           {relatedPerformances.length ? <><Text style={styles.sectionTitle}>Выступления</Text>{relatedPerformances.map(p => <Row key={id(p)} title={asText(p.category || p.discipline || 'Выступление')} subtitle={[p.discipline, p.dojang ? `Доянг ${p.dojang}` : ''].filter(Boolean).join(' · ')} right={p.placing ? `${p.placing} место` : 'Результат ›'} onPress={() => { setPerformanceId(id(p)); setPlacing(asText(p.placing)); setAward(asText(p.award)); setForm('result'); }} />)}</> : null}
           <EventTools event={selectedEventEntity} accent={accent} onUpdate={payload => add('event.update', payload, selectedEventEntity)} />
          <Text style={styles.sectionTitle}>Пригласить спортсмена</Text>
          {athletes.filter(a => !eventApplications.some(e => sameId(e.athleteId, a.id))).slice(0, 50).map(a => <Row key={id(a)} title={entityName(a)} right="Добавить" onPress={() => void add('event.entry.create', { eventId: selectedEventEntity.id, athleteId: a.id })} />)}
        </> : null}
      </> : <Empty title="Соревнований пока нет" detail="Создайте соревнование онлайн или офлайн. Данные отправятся при появлении связи." />}
      <View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Летние сборы</Text><Pressable onPress={() => setForm('camp')}><Text style={[styles.link, { color: readableAccent(accent) }]}>Добавить</Text></Pressable></View>
      {camps.length ? <>
        {camps.map(c => <Row key={id(c)} title={entityName(c)} subtitle={`${date(c.startsOn)} — ${date(c.endsOn)} · мест: ${asText(c.capacity)}`} right={`${applications.filter(a => sameId(a.eventId, c.id) && a.status === 'confirmed').length}/${asText(c.capacity)}`} selected={sameId(c.id, selectedCampEntity?.id)} onPress={() => setSelectedCamp(id(c))} />)}
        {selectedCampEntity ? <>
          <Text style={styles.sectionTitle}>Запись на сборы</Text>
          {campEntries.map(e => <Row key={id(e)} title={entityName(athletes.find(a => sameId(a.id, e.athleteId)) || { id: e.athleteId as string })} subtitle={e.status === 'confirmed' ? 'Место подтверждено' : e.status === 'waitlisted' ? 'В очереди' : asText(e.status)} right={e.status === 'confirmed' ? '✓' : undefined} />)}
          <Text style={styles.sectionTitle}>Пригласить спортсмена</Text>
          {athletes.filter(a => !campEntries.some(e => sameId(e.athleteId, a.id))).slice(0, 50).map(a => <Row key={id(a)} title={entityName(a)} right="Добавить" onPress={() => void add('event.entry.create', { eventId: selectedCampEntity.id, athleteId: a.id })} />)}
          <Text style={styles.formHelp}>Заявка, созданная без сети, не резервирует место. Сервер подтвердит место после ответа родителя.</Text>
        </> : null}
      </> : <Empty title="Сборов пока нет" detail="Создайте сборы с вместимостью. Место подтверждается сервером после ответа родителя." />}
    </> : null}
    {tab === 'payments' ? <>
      <Text style={styles.pageTitle}>Оплаты</Text>
      <Text style={styles.pageLead}>Суммы начислений сохранены по тарифу, действовавшему при оформлении.</Text>
      <View style={styles.summary}><Text style={styles.summaryLabel}>Подтверждённый остаток</Text><Text style={styles.summaryAmount}>{money(charges.filter(c => !c.reconciliationRequired).reduce((n, c) => n + Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0)), 0) / 100)}</Text></View>
      {data ? <EventBilling collections={collections} accent={accent} onChanged={async () => { await refresh(data); }} /> : null}
      {charges.length ? charges.map(c => {
        const athlete = athletes.find(a => sameId(a.id, c.athleteId));
        const due = Math.max(0, Number(c.amountKopecks || 0) - Number(c.paidKopecks || 0));
        return <Row key={id(c)} title={asText(c.title || c.description || c.kind || 'Начисление')} subtitle={[athlete ? entityName(athlete) : '', c.dueAt ? date(c.dueAt) : '', c.reconciliationRequired ? 'Требуется сверка старого платежа' : ''].filter(Boolean).join(' · ')} right={c.reconciliationRequired ? 'Сверить' : due === 0 ? 'Оплачено' : money(due / 100)} onPress={due > 0 && ['event','camp','travel','lodging'].includes(asText(c.kind)) ? () => { setSettlementCharge(id(c)); setSettlementAmount((due / 100).toFixed(2)); setForm('settlement'); } : undefined} />;
      }) : <Empty title="Начислений нет" detail="После синхронизации здесь появятся начисления и статусы оплат с сервера." />}
    </> : null}
    {tab === 'more' ? <><Text style={styles.pageTitle}>Работа приложения</Text><View style={styles.summary}><Text style={styles.summaryLabel}>Очередь отправки</Text><Text style={styles.summaryAmount}>{data?.outbox.length || 0}</Text><Text style={styles.rowSub}>Отметки и новые записи остаются на устройстве до подтверждения сервером.</Text></View><Button title={syncing ? 'Синхронизация…' : 'Синхронизировать'} onPress={() => data && void refresh(data)} accent={accent} disabled={syncing} /><View style={styles.sectionHeading}><Text style={styles.sectionTitle}>Требуют решения</Text><Text style={styles.count}>{data?.conflicts.length || 0}</Text></View>{data?.conflicts.length ? data.conflicts.map(c => <View key={c.id} style={styles.conflict}><Text style={styles.rowTitle}>{c.command.type}</Text><Text style={styles.rowSub}>{c.result.error || (c.result.status === 'conflict' ? 'Запись изменена на сервере' : 'Сервер отклонил действие')}</Text><View style={styles.actions}><Button title="Повторить с новой версией" kind="outline" accent={accent} onPress={() => Alert.alert('Повторить изменение?', 'Локальное изменение будет отправлено поверх текущей версии сервера.', [{ text: 'Отмена' }, { text: 'Повторить', onPress: () => void retryConflict(c).then(() => loadData(data.federation, data.staff)).then(setData) }])} /><Button title="Отменить мою правку" kind="quiet" accent={accent} onPress={() => void discardConflict(c.id).then(() => loadData(data.federation, data.staff)).then(setData)} /></View></View>) : <Empty title="Конфликтов нет" detail="Если сервер отклонит офлайн-изменение, оно появится здесь вместе с причиной." />}{data?.staff.role === 'federation_admin' ? <FederationThemeSettings federation={data.federation} accent={accent} onChanged={async theme => { setData(current => current ? { ...current, federation: theme } : current); await saveProfile(theme, data.staff, data.cursor); while (syncLock.current) await new Promise(resolve => setTimeout(resolve, 100)); await refresh({ ...data, federation: theme }); }} /> : null}{data && (data.staff.role === 'federation_admin' || data.staff.role === 'club_leader') ? <OrganizationSetup base={server} role={data.staff.role} collections={collections} accent={accent} onChanged={async () => { await refresh(data); }} /> : null}<PeriodReports accent={accent} /><Text style={styles.sectionTitle}>Аккаунт</Text><Row title={data?.staff.fullName || ''} subtitle={data?.staff.role} /><Button title="Сменить федерацию" kind="outline" accent={accent} onPress={() => Alert.alert('Удалить данные устройства?', 'Несинхронизированные изменения будут потеряны.', [{ text: 'Отмена' }, { text: 'Сменить федерацию', style: 'destructive', onPress: () => void signOut() }])} /></> : null}
  </ScrollView><View style={styles.nav}>{([['today', 'Занятия'], ['athletes', 'Спортсмены'], ['events', 'Турниры'], ['payments', 'Оплаты'], ['more', 'Ещё']] as const).map(([key, label]) => <Pressable key={key} onPress={() => setTab(key)} style={styles.navItem}><View style={[styles.navDot, tab === key && { backgroundColor: secondary }]} /><Text style={[styles.navLabel, tab === key && { color: readableAccent(accent), fontWeight: '800' }]}>{label}</Text></Pressable>)}</View>
  <Modal visible={!!form} animationType="slide" onRequestClose={() => setForm(null)}>
    <KeyboardAvoidingView style={styles.modal} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.modalContent} keyboardShouldPersistTaps="handled">
        <Text style={styles.pageTitle}>{form === 'athlete' ? 'Новый спортсмен' : form === 'family' ? 'Новая семья' : form === 'lesson' ? 'Занятие группы' : form === 'individualLesson' ? 'Индивидуальное занятие' : form === 'camp' ? 'Летние сборы' : form === 'performance' ? 'Новое выступление' : form === 'result' ? 'Итог выступления' : form === 'settlement' ? 'Принять оплату' : 'Новое соревнование'}</Text>
        {(form === 'athlete' || form === 'family') ? <>
          {form === 'family' ? <><Field label="Представитель семьи" value={familyName} onChangeText={setFamilyName} /><Field label="Телефон" value={familyPhone} onChangeText={setFamilyPhone} /></> : <>
            <Text style={styles.formHelp}>Выберите существующую семью:</Text>
            <ScrollView horizontal style={styles.chips}>{(collections.families || []).map(f => <Pressable key={id(f)} style={[styles.chip, sameId(athleteFamily, f.id) && { backgroundColor: accent }]} onPress={() => setAthleteFamily(id(f))}><Text style={[styles.chipText, sameId(athleteFamily, f.id) && { color: foregroundOn(accent) }]}>{entityName(f)}</Text></Pressable>)}</ScrollView>
            <Field label="ID семьи, если её нет в списке" value={athleteFamily} onChangeText={setAthleteFamily} keyboardType="numeric" />
          </>}
          <Field label="Фамилия и имя спортсмена" value={athleteName} onChangeText={setAthleteName} />
          <Field label="Дата рождения (ГГГГ-ММ-ДД)" value={athleteBirth} onChangeText={setAthleteBirth} />
          <Text style={styles.formHelp}>Группа: {selectedGroupEntity ? entityName(selectedGroupEntity) : 'не выбрана'}. При необходимости выберите её на экране занятий.</Text>
        </> : null}
        {(form === 'lesson' || form === 'individualLesson') ? <>
          <Text style={styles.formHelp}>Группа: {selectedGroupEntity ? entityName(selectedGroupEntity) : 'не выбрана'}</Text>
          {form === 'individualLesson' ? <><Text style={styles.fieldLabel}>Спортсмен</Text><ScrollView horizontal style={styles.chips}>{groupRoster.map(a => <Pressable key={id(a)} style={[styles.chip, sameId(individualAthlete, a.id) && { backgroundColor: accent }]} onPress={() => setIndividualAthlete(id(a))}><Text style={[styles.chipText, sameId(individualAthlete, a.id) && { color: foregroundOn(accent) }]}>{entityName(a)}</Text></Pressable>)}</ScrollView></> : null}
          <Field label="Начало (ГГГГ-ММ-ДД ЧЧ:ММ)" value={lessonStart} onChangeText={setLessonStart} />
          <Field label="Конец (ГГГГ-ММ-ДД ЧЧ:ММ)" value={lessonEnd} onChangeText={setLessonEnd} />
        </> : null}
        {(form === 'competition' || form === 'camp') ? <>
          <Text style={styles.formHelp}>Клуб: {entityName((collections.clubs || []).find(c => sameId(c.id, selectedClubId)) || { id: selectedClubId as string })}</Text>
          <Field label="Название" value={eventName} onChangeText={setEventName} />
          <Field label="Дата начала (ГГГГ-ММ-ДД)" value={eventStart} onChangeText={setEventStart} />
          <Field label="Дата окончания (ГГГГ-ММ-ДД)" value={eventEnd} onChangeText={setEventEnd} />
          <Field label="Место проведения" value={eventPlace} onChangeText={setEventPlace} />
          {form === 'camp' ? <Field label="Количество мест" value={eventCapacity} onChangeText={setEventCapacity} keyboardType="numeric" /> : null}
        </> : null}
        {form === 'performance' ? <>
          <Text style={styles.formHelp}>Заявка № {performanceEntry}</Text>
          <Text style={styles.fieldLabel}>Дисциплина</Text>
          <ScrollView horizontal style={styles.chips}>{([['tul','Туль'],['sparring','Спарринг'],['power','Сила удара'],['special_technique','Спецтехника'],['traditional_sparring','Традиционный спарринг'],['power_breaking','Силовое разбивание']] as const).map(([value,label]) => <Pressable key={value} style={[styles.chip, discipline === value && { backgroundColor: accent }]} onPress={() => setDiscipline(value)}><Text style={[styles.chipText, discipline === value && { color:'#fff' }]}>{label}</Text></Pressable>)}</ScrollView>
          <Field label="Категория (весовая, возрастная или техническая)" value={category} onChangeText={setCategory} />
          <Field label="Доянг" value={dojang} onChangeText={setDojang} />
        </> : null}
        {form === 'result' ? <><Field label="Место" value={placing} onChangeText={setPlacing} keyboardType="numeric" /><Field label="Награда" value={award} onChangeText={setAward} /></> : null}
        {form === 'settlement' ? <><Text style={styles.formHelp}>Начисление № {settlementCharge}</Text><Field label="Сумма в рублях" value={settlementAmount} onChangeText={setSettlementAmount} keyboardType="decimal-pad" /><Text style={styles.fieldLabel}>Способ оплаты</Text><ScrollView horizontal style={styles.chips}>{([['cash','Наличные'],['transfer','Перевод']] as const).map(([value,label]) => <Pressable key={value} style={[styles.chip, settlementMethod === value && { backgroundColor: accent }]} onPress={() => setSettlementMethod(value)}><Text style={[styles.chipText, settlementMethod === value && { color:'#fff' }]}>{label}</Text></Pressable>)}</ScrollView></> : null}
        {onlineError ? <Text style={styles.error}>{onlineError}</Text> : null}
        <Button title="Сохранить" accent={accent} onPress={() => {
          const birthValid = /^\d{4}-\d{2}-\d{2}$/.test(athleteBirth);
          if (form === 'athlete' || form === 'family') {
            if (!selectedGroupEntity || athleteName.trim().length < 2 || !birthValid || (form === 'athlete' && !athleteFamily) || (form === 'family' && (familyName.trim().length < 2 || familyPhone.trim().length < 5))) { setOnlineError('Укажите группу, спортсмена, дату рождения и данные семьи'); return; }
            if (form === 'family') void add('family.create', { groupId: selectedGroupEntity.id, representativeName: familyName.trim(), phone: familyPhone.trim(), athletes: [{ fullName: athleteName.trim(), birthDate: athleteBirth }] });
            else void add('athlete.create', { familyId: Number(athleteFamily), groupId: selectedGroupEntity.id, fullName: athleteName.trim(), birthDate: athleteBirth });
          } else if (form === 'lesson' || form === 'individualLesson') {
            const start = new Date(lessonStart.replace(' ', 'T')); const end = new Date(lessonEnd.replace(' ', 'T'));
            if (!selectedGroupEntity || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start || (form === 'individualLesson' && !individualAthlete)) { setOnlineError('Укажите группу, спортсмена и правильное время занятия'); return; }
            void add('lesson.create', { groupId: selectedGroupEntity.id, ...(form === 'individualLesson' ? { athleteId: Number(individualAthlete) } : {}), startsAt: start.toISOString(), endsAt: end.toISOString() }, undefined, commandId => setSelectedLesson(localIdFor(commandId)));
          } else if (form === 'performance') {
            if (!performanceEntry || !category.trim()) { setOnlineError('Укажите категорию выступления'); return; }
            void add('event.performance.create', { entryId: Number(performanceEntry), discipline, category: category.trim(), dojang: dojang.trim() || null });
          } else if (form === 'result') {
            const original = performances.find(p => id(p) === performanceId);
            if (!original || (placing && (!Number.isSafeInteger(Number(placing)) || Number(placing) < 1))) { setOnlineError('Укажите правильное место'); return; }
            void add('event.performance.result', { performanceId: Number(performanceId), placing: placing || null, award: award.trim() || null }, original);
          } else if (form === 'settlement') {
            const amount = Number(settlementAmount.replace(',', '.'));
            const kopecks = Math.round(amount * 100);
            if (!Number.isFinite(amount) || kopecks < 1 || Math.abs(amount * 100 - kopecks) > 0.001) { setOnlineError('Укажите сумму в рублях с точностью до копейки'); return; }
            void add('charge.settle', { chargeId: Number(settlementCharge), amountKopecks: kopecks, method: settlementMethod });
          } else {
            if (!selectedClubId || !eventName.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(eventStart) || (form === 'camp' && Number(eventCapacity) < 1)) { setOnlineError('Укажите клуб, название, даты и вместимость'); return; }
            void add('event.create', { type: form, clubId: selectedClubId, title: eventName.trim(), startsOn: eventStart, endsOn: eventEnd || eventStart, location: eventPlace.trim(), ...(form === 'camp' ? { capacity: Number(eventCapacity) } : {}) });
          }
          setForm(null); setOnlineError('');
        }} />
        <Button title="Отмена" kind="quiet" accent={accent} onPress={() => { setForm(null); setOnlineError(''); }} />
      </ScrollView>
    </KeyboardAvoidingView>
  </Modal></View>;
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: '#fff', paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight : 48 }, loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }, auth: { flex: 1, backgroundColor: surface }, authContent: { flexGrow: 1, justifyContent: 'center', padding: 28, gap: 14 }, brandMark: { width: 70, height: 70, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }, brandMarkText: { color: '#fff', fontSize: 23, fontWeight: '900' }, authTitle: { color: ink, fontSize: 31, lineHeight: 36, fontWeight: '800' }, authLead: { color: muted, fontSize: 16, lineHeight: 23, marginBottom: 16 }, field: { marginVertical: 6 }, fieldLabel: { color: ink, fontSize: 14, fontWeight: '700', marginBottom: 7 }, input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#D7E0E5', borderRadius: 10, minHeight: 48, paddingHorizontal: 14, paddingVertical: 10, color: ink, fontSize: 16 }, button: { minHeight: 47, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 9, marginVertical: 5 }, buttonText: { color: '#fff', fontWeight: '800', fontSize: 15, textAlign: 'center' }, error: { backgroundColor: '#FFF0EE', color: '#9D342A', padding: 12, borderRadius: 8, marginVertical: 8 }, header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: '#E6EBEE' }, headerBrand: { color: ink, fontSize: 17, fontWeight: '800' }, headerSub: { color: muted, fontSize: 12, marginTop: 4 }, logo: { width: 38, height: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center' }, offlineBanner: { backgroundColor: '#FEF2DA', paddingHorizontal: 20, paddingVertical: 10 }, offlineText: { color: '#7B5719', fontSize: 13 }, page: { padding: 20, paddingBottom: 36 }, pageTitle: { color: ink, fontSize: 27, lineHeight: 32, fontWeight: '800' }, pageLead: { color: muted, fontSize: 14, lineHeight: 20, marginTop: 8, marginBottom: 18 }, sectionHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 22, marginBottom: 10 }, sectionTitle: { color: ink, fontSize: 18, fontWeight: '800', marginTop: 20, marginBottom: 10 }, count: { color: muted, fontSize: 13 }, link: { fontSize: 14, fontWeight: '800' }, chips: { marginVertical: 9, flexGrow: 0 }, chip: { borderWidth: 1, borderColor: '#CCD8DE', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 9, marginRight: 8 }, chipText: { color: ink, fontSize: 14, fontWeight: '700' }, lessonChip: { borderWidth: 2, borderColor: '#DAE3E7', borderRadius: 12, padding: 12, marginRight: 8, minWidth: 78 }, lessonDay: { color: ink, fontSize: 14, fontWeight: '700' }, lessonTime: { color: muted, fontSize: 13, marginTop: 3 }, row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#E8EDF0', gap: 10 }, rowSelected: { backgroundColor: '#F0F8FA', marginHorizontal: -10, paddingHorizontal: 10, borderRadius: 8 }, rowTitle: { color: ink, fontSize: 15, fontWeight: '700' }, rowSub: { color: muted, fontSize: 12, marginTop: 4, lineHeight: 17 }, rowRight: { color: muted, fontSize: 13, fontWeight: '700' }, attendanceRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomColor: '#E8EDF0', borderBottomWidth: 1, gap: 14 }, check: { width: 30, height: 30, borderWidth: 2, borderColor: '#B5C4CB', borderRadius: 8, alignItems: 'center', justifyContent: 'center' }, empty: { backgroundColor: surface, padding: 20, borderRadius: 12, marginVertical: 14 }, emptyTitle: { color: ink, fontWeight: '800', fontSize: 15 }, emptyDetail: { color: muted, lineHeight: 19, fontSize: 13, marginTop: 6 }, summary: { backgroundColor: '#E8F2F5', padding: 20, borderRadius: 12, marginVertical: 12 }, summaryLabel: { color: '#375B6C', fontSize: 13, fontWeight: '700' }, summaryAmount: { color: ink, fontSize: 26, fontWeight: '800', marginTop: 6 }, nav: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#E5EBEE', paddingBottom: Platform.OS === 'ios' ? 18 : 5, backgroundColor: '#fff' }, navItem: { flex: 1, alignItems: 'center', paddingVertical: 10 }, navDot: { width: 16, height: 4, borderRadius: 3, backgroundColor: 'transparent', marginBottom: 7 }, navLabel: { color: muted, fontSize: 10, textAlign: 'center' }, modal: { flex: 1, backgroundColor: surface }, modalContent: { padding: 24, paddingTop: 72, paddingBottom: 48 }, formHelp: { color: muted, fontSize: 13, lineHeight: 19, marginVertical: 8 }, conflict: { backgroundColor: surface, borderRadius: 10, padding: 14, marginVertical: 8 }, eventEntry: { backgroundColor: surface, paddingHorizontal: 12, paddingBottom: 8, borderRadius: 10, marginBottom: 8 }, actions: { marginTop: 10 }
});
