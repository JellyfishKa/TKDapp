import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, View, useWindowDimensions } from 'react-native';
import { useCameraPermissions } from 'expo-camera';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { acceptInvite, configureDeviceIdentity, configureRefreshTokenStore, login, normalizeServerUrl, SignedIn } from './src/api';
import { DeviceIdentity, deviceName, devicePlatform } from './src/security/deviceInfo';
import { disabledDeviceText, LoginChallenge } from './src/security/deviceLogin';
import { LoginRequestPrompt } from './src/security/LoginRequestPrompt';
import { DeviceVerification } from './src/screens/DeviceVerification';
import { submitInvite, validateInvitePassword } from './src/invitePassword';
import { cleanupReportCache } from './src/reports';
import { activeServer, launchServer, registerOfflineShell, reloadPage, requestPersistentStorage } from './src/launch';
import { prepareQrScanner } from './src/qrScanner';
import { useAttendanceReminders } from './src/notifications/useAttendanceReminders';
import { clearAttendanceReminders } from './src/notifications/attendanceNotifications';
import { checkPin, clearAccount, deviceId, forgetSessionWithoutPin, getMeta, openLocal, putMeta, readAppearance, readProfile, saveAppearance, savePin, saveRefreshToken, saveSession, signOutAccount } from './src/local';
import { configureErrorReporting, installGlobalHandlers } from './src/errorReporting';
import { ErrorBoundary } from './src/ErrorBoundary';
import { acceptBootstrap, AppData, bootstrap, loadData, readUnsent } from './src/sync';
import { asText, Entity, Federation, sameId, Tab } from './src/types';
import { NavigationProvider, useNavigationStack } from './src/navigation';
import { BottomNav, SideNav, ThemeStatusBar, UiThemeProvider, useResolvedTheme } from './src/ui';
import { Appearance, DEFAULT_APPEARANCE } from './src/ui/appearance';
import { AuthScreen, InviteScreen, LoadingScreen, OtherTabScreen } from './src/screens/AuthScreens';
import { distributionFocusFor } from './src/athletes/DistributionScreen';
import { resetTrainingFilters } from './src/athletes/filterMemory';
import { EntryForms } from './src/screens/EntryForms';
import type { EventKind } from './src/events/eventList';
import { AppUpdateBanner } from './src/AppUpdateBanner';
import { LicenseContext } from './src/licenseContext';
import { roleLabel, selectAttendance, unsentCount } from './src/screens/model';
import type { FormInit, FormKind } from './src/screens/shared';
import { showAlert } from './src/ui/dialog';
import { WEB_DESKTOP_BREAKPOINT, WEB_MAX_WIDTH, webColumn } from './src/ui/webLayout';
import { TapPrompt } from './src/ui/TapPrompt';
import { useForeground } from './src/shell/clock';
import { Phase, signInError, signInFailure, startState } from './src/shell/startup';
import { useSync } from './src/shell/useSync';
import { AddCommand, routeOverlay } from './src/shell/routes';
import { tabContent } from './src/shell/tabs';
import { useDeviceDisabled, useMappedLesson } from './src/shell/effects';
import { endServerSession, queueChange, signOutRefused, updateApp } from './src/shell/actions';
import { SyncProblemBanner, TopBar, useShellStyles } from './src/shell/TopBar';
import { addAthleteRoute, navItems, selectedClubId, syncStatus } from './src/shell/derived';

/** Web: the browser line for error reports (Platform.Version is empty on web). */
function webBrowser(): string {
  return typeof navigator === 'undefined' ? 'web' : navigator.userAgent.slice(0, 120);
}
// 0.8.0 error reports: queued in the encrypted local database, sent after a successful sync (src/errorReporting.ts).
configureErrorReporting({ storage: { get: getMeta, put: putMeta }, platform: Platform.OS, osVersion: Platform.OS === 'web' ? webBrowser() : String(Platform.Version) });
installGlobalHandlers();
// 0.8.2: a refresh token rotated by the server is stored by every caller of refreshToken() (sync, exports, guest search).
configureRefreshTokenStore(saveRefreshToken);
/** 0.8.7: how this install introduces itself at sign-in and on every refresh (the id stays after sign-out). */
async function deviceIdentity(): Promise<DeviceIdentity> {
  const release = (Platform.constants as { Release?: string } | undefined)?.Release;
  const isPad = Platform.OS === 'ios' && !!(Platform as { isPad?: boolean }).isPad;
  return { deviceId: await deviceId(), platform: devicePlatform(Platform.OS),
    deviceName: deviceName({ os: Platform.OS, release, isPad, userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent }) };
}
configureDeviceIdentity(deviceIdentity);

/** 0.8.9 «Оформление» of this device: read once at start, saved on every change, re-read after «Сменить федерацию». */
function useDeviceAppearance() {
  const [appearance, setAppearance] = useState<Appearance | null>(null);
  const reload = useCallback(() => readAppearance().catch(() => DEFAULT_APPEARANCE).then(setAppearance), []);
  useEffect(() => { void reload(); }, [reload]);
  const change = useCallback((next: Appearance) => {
    setAppearance(next);
    void saveAppearance(next).catch(error => console.warn('Saving the appearance failed:', error));
  }, []);
  return { appearance, change, reload };
}
type AppearanceControl = Omit<ReturnType<typeof useDeviceAppearance>, 'appearance'> & { appearance: Appearance };

export default function App() {
  // «Перезапустить» on the error screen remounts the whole interface; the data on the phone stays.
  const [generation, setGeneration] = useState(0);
  const { appearance, change, reload } = useDeviceAppearance();
  const theme = useResolvedTheme(appearance || DEFAULT_APPEARANCE, null);
  // A moment at start while the choice is read, so a dark theme never flashes light.
  if (!appearance) return null;
  // Web: «Сохранить файл» / «Открыть письмо» when a download or a letter needs one more tap (src/platform/tapPrompt.ts).
  return <SafeAreaProvider><UiThemeProvider theme={theme}><ErrorBoundary onRestart={() => setGeneration(n => n + 1)}><AppContent key={generation} appearance={{ appearance, change, reload }} /></ErrorBoundary>{Platform.OS === 'web' ? <TapPrompt /> : null}</UiThemeProvider></SafeAreaProvider>;
}

function AppContent({ appearance }: { appearance: AppearanceControl }) {
  const insets = useSafeAreaInsets();
  const windowSize = useWindowDimensions();
  const [phase, setPhase] = useState<Phase>('loading');
  const [serverInput, setServerInput] = useState('');
  const [server, setServer] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [invitePasswordConfirmation, setInvitePasswordConfirmation] = useState('');
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const invitePasswordError = validateInvitePassword(invitePassword, invitePasswordConfirmation);
  function clearInvitePassword() { setInvitePassword(''); setInvitePasswordConfirmation(''); setShowInvitePassword(false); }
  const [pin, setPin] = useState('');
  const [scanner, setScanner] = useState(false);
  // Web: no permission query on start (Safari rejects it); the browser asks when the scanner opens.
  const [cameraPermission, requestCameraPermission] = useCameraPermissions({ get: Platform.OS !== 'web' });
  const [data, setData] = useState<AppData | null>(null);
  const [tab, setTab] = useState<Tab>('today');
  const [busy, setBusy] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  /** Federation theme kept after «Выйти из аккаунта», used to colour the sign-in screens. */
  const [savedTheme, setSavedTheme] = useState<Federation | null>(null);
  const [form, setForm] = useState<FormKind | null>(null);
  const [formInit, setFormInit] = useState<FormInit>({});
  const [formOpenCount, setFormOpenCount] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [selectedLesson, setSelectedLesson] = useState('');
  /** 0.9.1 «Турниры | Сборы»; an opened event is the route `event`. */
  const [eventsKind, setEventsKind] = useState<EventKind>('competition');
  /** 0.8.7: sign-in from a new device waits for the second factor («Подтвердите вход»). */
  const [challenge, setChallenge] = useState<{ challenge: LoginChallenge; deviceId: string } | null>(null);
  /** 0.8.7: the server refused this old version at sign-in (426). */
  const [updateRequired, setUpdateRequired] = useState(false);
  const dataRef = useRef<AppData | null>(data);
  dataRef.current = data;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const sync = useSync(dataRef, phaseRef, setData);
  const { refresh, syncing, syncProblem, problemDetail, settleSync } = sync;
  // Android back: pop the stack first, then return to «Сегодня», then let Android leave the app.
  const nav = useNavigationStack(() => { if (phase === 'ready' && tab !== 'today') { setTab('today'); return true; } return false; });
  useAttendanceReminders(data, server, phase, target => {
    setSelectedGroup(target.groupId); setSelectedLesson(target.lessonId);
    nav.navigate({ name: 'attendance' });
  });
  // Error reports name the current screen and scrub the names and contacts found in the data on the phone.
  configureErrorReporting({ collections: () => dataRef.current?.collections, screen: () => nav.current?.name || tab });

  // Federation colours: of the loaded data, or kept after «Выйти из аккаунта» for the sign-in screens.
  const theme = useResolvedTheme(appearance.appearance, data?.federation || savedTheme);
  const { accent, colors } = theme;
  const s = useShellStyles(theme);
  const collections = data?.collections || {};

  useEffect(() => {
    void startState(launchServer()).then(start => {
      setServer(start.server); setServerInput(start.serverInput); setSavedTheme(start.savedTheme); setData(start.data);
      setOnlineError(start.onlineError); setPhase(start.phase);
    });
  }, []);
  useEffect(() => { void cleanupReportCache().catch(() => {}); requestPersistentStorage(); registerOfflineShell(); }, []);
  useEffect(() => { if (phase === 'ready' && data) void refresh(data, true); }, [phase]);
  useForeground(sync.syncIfReady, sync.stopRetry);
  useMappedLesson(data, selectedLesson, setSelectedLesson);

  /** The server typed or scanned: on to sign-in, or why the address is not one. */
  function chooseServer(value: string) { try { setServer(activeServer(normalizeServerUrl(value))); setOnlineError(''); setPhase('login'); } catch (error) { setOnlineError(asText((error as Error).message)); } }
  async function signIn() {
    setBusy(true); setOnlineError(''); setUpdateRequired(false);
    try {
      const device = await deviceIdentity();
      const answer = await login(server, email.trim(), password, device);
      // 0.8.7: a new device confirms the sign-in first («Подтвердите вход»).
      if (answer.kind === 'challenge') { setChallenge({ challenge: answer.challenge, deviceId: device.deviceId }); return; }
      await completeSignIn(answer.session);
    } catch (error) { signInFailed(error); }
    finally { setBusy(false); }
  }
  /** The session of a trusted device (at once, or after the second factor): load the data, then «Придумайте PIN». */
  async function completeSignIn(auth: SignedIn) {
    await openLocal();
    const snapshot = await bootstrap(server, auth.token);
    setData(await acceptBootstrap(snapshot));
    await saveSession(server, auth.token, auth.refreshToken);
    setPassword(''); setChallenge(null); setPhase('setupPin');
  }
  function signInFailed(error: unknown) {
    setChallenge(null);
    const failure = signInFailure(error);
    if (failure.updateRequired) setUpdateRequired(true);
    setOnlineError(failure.message);
    if (failure.phase) setPhase(failure.phase);
  }
  /**
   * 0.8.7: the server answered «Устройство отключено» (signed out from another device, by the administrator, or a copy
   * of the session was used): sign out here at once. Web: the data are deleted from the browser too.
   */
  async function signOutDisabledDevice(message: string) {
    const federation = dataRef.current?.federation || null;
    await settleSync();
    // The session and the PIN always go. The account's data are deleted only when nothing waits to be sent (web too):
    // unsent changes stay on this device until the same account signs in again and sends them.
    try { await clearAttendanceReminders().catch(error => console.warn("Clearing attendance reminders failed:", error)); await forgetSessionWithoutPin(); }
    catch (error) { console.warn('Signing out a disabled device failed:', error); }
    const left = await readUnsent().catch(() => []);
    setSavedTheme(federation);
    leaveToSignIn('login');
    setOnlineError(disabledDeviceText(message, left.length));
  }
  useDeviceDisabled(phaseRef, signOutDisabledDevice);
  async function activateInvite() {
    setBusy(true); setOnlineError('');
    try {
      await submitInvite(acceptInvite, server, inviteCode, invitePassword, invitePasswordConfirmation);
      setInviteCode(''); clearInvitePassword(); setPhase('login');
      showAlert('Учётная запись создана', 'Войдите с почтой из приглашения и новым паролем.');
    } catch (error) { setOnlineError(signInError(error)); }
    finally { setBusy(false); }
  }
  async function unlock() {
    try {
      if (!(await checkPin(pin))) { setOnlineError('Неверный PIN. Попробуйте ещё раз.'); return; }
      setPin(''); setOnlineError('');
      if (!data) {
        // «ready» without local data (should not happen): reload the profile instead of showing an endless PIN screen.
        const profile = await readProfile();
        if (!profile) { setPhase('login'); return; }
        setData(await loadData(profile.federation, profile.staff));
      }
      setPhase('ready');
    } catch (error) { setOnlineError(asText((error as Error).message)); }
  }
  async function configurePin() {
    // Only the «Придумайте PIN» step may write a PIN; any other state with an existing PIN must check it instead.
    if (phase !== 'setupPin') { await unlock(); return; }
    try { await savePin(pin); setPin(''); setOnlineError(''); setPhase('ready'); }
    catch (error) { setOnlineError(asText((error as Error).message)); }
  }
  const add: AddCommand = (type, payload, entity, onQueued) => queueChange(data, setData, sync.scheduleSilent, type, payload, entity, onQueued);
  const attendanceView = selectAttendance(collections, data?.outbox || [], data?.idMappings, selectedGroup, selectedLesson);
  function startScanner() { prepareQrScanner(); setScanner(true); if (!cameraPermission?.granted) void requestCameraPermission(); }
  function leaveToSignIn(nextPhase: 'login' | 'connect') {
    nav.reset(); setData(null); setTab('today'); setSelectedGroup(''); setSelectedLesson(''); resetTrainingFilters();
    // The next person must not see the previous user's e-mail, password or PIN.
    setEmail(''); setPassword(''); setPin(''); setOnlineError(''); sync.setSyncProblem(null);
    setPhase(nextPhase);
  }
  /** «Сменить федерацию»: deletes everything, including the server address and the theme. */
  async function changeFederation() {
    await settleSync();
    const endSession = await endServerSession();
    await clearAttendanceReminders().catch(error => console.warn("Clearing attendance reminders failed:", error));
    await clearAccount();
    endSession();
    setServer(''); setServerInput(''); setSavedTheme(null);
    void appearance.reload();
    leaveToSignIn('connect');
  }
  /** «Выйти из аккаунта»: keeps the server address and the theme; refuses while changes wait to be sent. */
  async function signOutOfAccount() {
    const federation = data?.federation || null;
    await settleSync();
    const endSession = await endServerSession();
    try { await signOutAccount(); await clearAttendanceReminders().catch(error => console.warn("Clearing attendance reminders failed:", error)); endSession(); }
    catch (error) { signOutRefused(error, data, setData); return; }
    setSavedTheme(federation);
    leaveToSignIn('login');
  }
  /** «Отправить и выйти»: sends the outbox now and signs out only when nothing is left. */
  async function sendThenSignOut() {
    if (!data) return;
    await settleSync();
    await refresh(dataRef.current || data);
    const left = await readUnsent().catch(() => data.outbox);
    if (left.length) { showAlert('Не всё отправлено', `Ждут отправки: ${left.length}. Проверьте интернет и попробуйте ещё раз.`); return; }
    await signOutOfAccount();
  }
  function openForm(kind: FormKind, init: FormInit = {}) { setFormInit(init); setForm(kind); setFormOpenCount(n => n + 1); }
  function selectGroup(groupId: string) { setSelectedGroup(groupId); setSelectedLesson(''); }
  /** Opens the «Новый спортсмен» wizard, starting from the hall and group selected on the attendance screen, if any. */
  function openAddAthlete() { nav.navigate(addAthleteRoute(collections, selectedGroup)); }

  if (phase === 'loading') return <LoadingScreen />;
  if (phase === 'otherTab') return <OtherTabScreen message={onlineError} onReload={reloadPage} />;
  if (phase === 'invite') return <UiThemeProvider theme={theme}><InviteScreen server={server} busy={busy} error={onlineError}
    inviteCode={inviteCode} setInviteCode={setInviteCode} password={invitePassword} setPassword={setInvitePassword}
    confirmation={invitePasswordConfirmation} setConfirmation={setInvitePasswordConfirmation}
    showPassword={showInvitePassword} toggleShowPassword={() => setShowInvitePassword(value => !value)} passwordError={invitePasswordError}
    onSubmit={() => void activateInvite()} onBack={() => { clearInvitePassword(); setOnlineError(''); setPhase('login'); }} /></UiThemeProvider>;
  if (phase === 'login' && challenge) return <UiThemeProvider theme={theme}><DeviceVerification key={challenge.challenge.challengeId} server={server}
    challenge={challenge.challenge} deviceId={challenge.deviceId} onStartOver={() => { setChallenge(null); setOnlineError(''); }}
    onSignedIn={async session => { try { await completeSignIn(session); } catch (error) { signInFailed(error); } }} /></UiThemeProvider>;
  if (phase !== 'ready' || !data) return <UiThemeProvider theme={theme}><AuthScreen phase={phase === 'ready' ? 'pin' : phase} server={server} busy={busy} error={onlineError}
    updateAction={updateRequired && phase === 'login' ? { title: Platform.OS === 'web' ? 'Обновить страницу' : 'Скачать новую версию', onPress: () => updateApp(server) } : undefined}
    serverInput={serverInput} setServerInput={setServerInput} email={email} setEmail={setEmail} password={password} setPassword={setPassword} pin={pin} setPin={setPin}
    onConnect={() => chooseServer(serverInput)} onScan={startScanner} onSignIn={() => void signIn()} onInvite={() => { setOnlineError(''); setPhase('invite'); }} onOtherServer={() => setPhase('connect')}
    onPin={() => void (phase === 'setupPin' ? configurePin() : unlock())} onReset={() => void changeFederation()}
    scanner={scanner} cameraGranted={!!cameraPermission?.granted} onCloseScanner={() => setScanner(false)}
    onScanned={value => { setServerInput(value); setScanner(false); chooseServer(value); }} /></UiThemeProvider>;

  const reload = () => loadData(data.federation, data.staff).then(setData);
  const routeContext = {
    data, nav, server, accent, syncing, appearance, selectedGroup, selectedLesson, selectGroup, setSelectedLesson, setData, add, openForm, refresh, refreshFresh: sync.refreshFresh, reload,
    scheduleSilent: sync.scheduleSilent, isSyncing: sync.isSyncing,
    // 0.9.1: «Открыть распределение по группам» of a card opens «Распределить по группам» at the athlete's name and hall.
    openGroupAssignment: (athlete: Entity) => nav.navigate({ name: 'distribution', ...distributionFocusFor(data.collections, athlete) }),
    changeFederation: () => void changeFederation(), signOutOfAccount: () => void signOutOfAccount(), sendThenSignOut: () => void sendThenSignOut(),
  };
  const status = syncStatus(syncing, data.conflicts.length, unsentCount(data), colors);
  const desktopWeb = Platform.OS === 'web' && windowSize.width >= WEB_DESKTOP_BREAKPOINT;

  return <UiThemeProvider theme={theme}><NavigationProvider value={nav}><LicenseContext.Provider value={{ license: data.license || null, outbox: data.outbox }}>
    <View style={[s.app, webColumn, webColumn && windowSize.width > WEB_MAX_WIDTH && s.webColumnFramed]}>
      <ThemeStatusBar />
      <View style={[{ flex: 1, flexDirection: desktopWeb ? 'row' : 'column' }, Platform.OS === 'web' && nav.current ? { display: 'none' } : null]} importantForAccessibility={nav.current ? 'no-hide-descendants' : 'auto'}>
        {desktopWeb ? (
          <SideNav
            federation={data.federation}
            status={status}
            items={navItems(data.conflicts.length)}
            active={tab}
            onChange={setTab}
            onOpenSync={() => nav.navigate({ name: 'sync' })}
            staffName={data.staff.fullName}
            roleText={roleLabel(data.staff.role)}
          />
        ) : (
          <TopBar federation={data.federation} status={status} insets={insets} onOpenSync={() => nav.navigate({ name: 'sync' })} />
        )}
        <View style={{ flex: 1 }}>
          {syncProblem ? <SyncProblemBanner problem={syncProblem} detail={problemDetail} onToggleDetail={() => sync.setProblemDetail(value => !value)} onRetry={() => void refresh(data)} /> : null}
          {/* Update check: offline or unreachable means «no update», so it never blocks offline work. */}
          {/* Web: always the version on the server, there is no APK to update. */}
          {Platform.OS === 'web' ? null : <View style={{ paddingHorizontal: 12 }}><AppUpdateBanner base={server || null} refreshKey={sync.updateCheckKey} /></View>}
          <ScrollView key={tab} style={{ flex: 1 }} contentContainerStyle={[s.page, { paddingLeft: insets.left + (desktopWeb ? 28 : 16), paddingRight: insets.right + (desktopWeb ? 28 : 16), paddingTop: desktopWeb ? 20 : undefined }]} refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void refresh(data)} tintColor={accent} colors={[accent]} />} keyboardShouldPersistTaps="handled">
            {tabContent(tab, { data, nav, server, add, openForm, refresh, setTab, setSelectedGroup, setSelectedLesson, openAddAthlete,
              eventsKind, setEventsKind })}
          </ScrollView>
          {desktopWeb ? null : <BottomNav items={navItems(data.conflicts.length)} active={tab} onChange={setTab} />}
        </View>
      </View>

      {routeOverlay(routeContext, insets, s)}

      <EntryForms form={form} openCount={formOpenCount} init={formInit} onClose={() => setForm(null)} collections={collections}
        selectedGroupEntity={attendanceView.selectedGroupEntity} groupRoster={attendanceView.groupRoster} selectedClubId={selectedClubId(collections, attendanceView.selectedGroupEntity)} role={data.staff.role}
        onSelectGroup={selectGroup} add={add} onLessonQueued={setSelectedLesson}
        onEventQueued={(eventId, kind) => { setEventsKind(kind); nav.navigate({ name: 'event', eventId }); }} />
      {/* 0.8.7: «Вход в ваш аккаунт с нового устройства… Это вы?» */}
      <LoginRequestPrompt checkKey={sync.loginCheckKey} />
    </View>
  </LicenseContext.Provider></NavigationProvider></UiThemeProvider>;
}
