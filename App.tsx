import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, KeyboardAvoidingView, Linking, Platform, Pressable, RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { useCameraPermissions } from 'expo-camera';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { acceptInvite, configureDeviceDisabled, configureDeviceIdentity, configureRefreshTokenStore, guardianLinkCode, inviteGuardian, login, logout, normalizeServerUrl, refreshToken, SignedIn } from './src/api';
import { DeviceIdentity, deviceName, devicePlatform } from './src/security/deviceInfo';
import { disabledDeviceText, LoginChallenge } from './src/security/deviceLogin';
import { LoginRequestPrompt } from './src/security/LoginRequestPrompt';
import { DeviceVerification } from './src/screens/DeviceVerification';
import { SecurityScreen } from './src/screens/SecurityScreen';
import { fetchAppVersion } from './src/appUpdate';
import { submitInvite, validateInvitePassword } from './src/invitePassword';
import { cleanupReportCache } from './src/reports';
import { launchServer, onBrowserOnline, PIN_REQUIRED_FOR_SAVED_SESSION, registerOfflineShell, reloadPage, requestPersistentStorage } from './src/launch';
import { isOtherTabProblem } from './src/dbPlatform';
import { startPhase } from './src/startPhase';
import { prepareQrScanner } from './src/qrScanner';
import { checkPin, clearAccount, deviceId, forgetSessionWithoutPin, getMeta, getServer, getSession, hasPin, openLocal, putMeta, readAppearance, readProfile, readSavedFederation, saveAppearance, savePin, saveProfile, saveRefreshToken, saveSession, sessionEpoch, signOutAccount, UnsentChangesError } from './src/local';
import { configureErrorReporting, conflictSummary, flushErrors, installGlobalHandlers, recordError } from './src/errorReporting';
import { ErrorBoundary } from './src/ErrorBoundary';
import { AboutScreen } from './src/AboutScreen';
import { ClientErrorsScreen } from './src/ClientErrorsScreen';
import { acceptBootstrap, AppData, bootstrap, createSyncRetry, discardConflict, loadData, newCommand, queueCommand, readUnsent, retryableSyncError, retryConflict, synchronize, syncIdle } from './src/sync';
import { asText, Entity, Federation, sameId, Tab } from './src/types';
import { describeProblem, OFFLINE_SIGN_IN_MESSAGE, ProblemInfo } from './src/errors';
import { createTrailingDebounce } from './src/writeQueue';
import { foregroundOn } from './src/theme';
import { NavigationProvider, Route, useNavigationStack } from './src/navigation';
import { BottomNav, id, makeStyles, Notice, NavItem, space, ThemeStatusBar, type, UiThemeProvider, useResolvedTheme } from './src/ui';
import { Appearance, DEFAULT_APPEARANCE } from './src/ui/appearance';
import { AppearanceScreen } from './src/screens/AppearanceScreen';
import { AuthScreen, InviteScreen, LoadingScreen, OtherTabScreen } from './src/screens/AuthScreens';
import { TodayScreen } from './src/screens/TodayScreen';
import { AttendanceScreen } from './src/screens/AttendanceScreen';
import { AthletesFocus, AthletesScreen, athletesFocusFor } from './src/screens/AthletesScreen';
import { EventsScreen } from './src/screens/EventsScreen';
import { PaymentsScreen } from './src/screens/PaymentsScreen';
import { MoreScreen } from './src/screens/MoreScreen';
import { AccountScreen, FederationReportsScreen, SetupScreen, SyncScreen, ThemeScreen } from './src/screens/MoreRoutes';
import { AddAthleteWizard, AthleteCard, UnassignedAthletes, pendingNewAthletes } from './src/athletes';
import { StaffScreen } from './src/staff/StaffScreen';
import { resetTrainingFilters } from './src/TrainingManagement';
import { ReportsScreen } from './src/schedule/ReportsScreen';
import { EntryForms } from './src/screens/EntryForms';
import { AcceptPaymentScreen } from './src/screens/AcceptPaymentScreen';
import { EquipmentSaleScreen } from './src/screens/EquipmentSaleScreen';
import { AthleteProfileForm } from './src/register/AthleteProfileForm';
import { RegisterScreen } from './src/register/RegisterScreen';
import { ApplicationScreen } from './src/events/ApplicationScreen';
import { EntryEditorScreen } from './src/events/EntryEditorScreen';
import { FederationApplicationScreen } from './src/events/FederationApplicationScreen';
import { ResultsScreen } from './src/events/ResultsScreen';
import { AppUpdateBanner } from './src/AppUpdateBanner';
import { AppVersionAdmin } from './src/AppVersionAdmin';
import { DaysOffScreen } from './src/schedule/DaysOffScreen';
import { LicenseScreen } from './src/screens/LicenseScreen';
import { licenseRefusal, newLicenseConflicts } from './src/license';
import { LicenseContext } from './src/licenseContext';
import { selectAttendance, unsentCount } from './src/screens/model';
import type { FormInit, FormKind } from './src/screens/shared';
import { showAlert } from './src/ui/dialog';
import { WEB_MAX_WIDTH, webColumn } from './src/ui/webLayout';
import { TapPrompt } from './src/ui/TapPrompt';

/** Route screens that bring their own ScrollView and header; the overlay must not wrap them in another one. */
const selfScrollingRoutes = new Set<Route['name']>(['athlete', 'addAthlete', 'unassigned', 'staff', 'reports', 'attendance', 'register', 'athleteProfile', 'application', 'federationApplication', 'entryEditor', 'results']);
/** The silent sync after taps waits this long after the last tap, so a burst of taps is sent in one sync. */
const SILENT_REFRESH_DELAY_MS = 1800;
/** While the app is open the clock screens (<Ticking>) are redrawn once a minute, so «Сегодня» and «Идёт сейчас» follow the clock. */
const CLOCK_TICK_MS = 60_000;
/** Message shown (and thrown to the caller) when a change could not be written to the phone's database. */
const SAVE_FAILED = 'Изменение не сохранилось на этом устройстве. Попробуйте нажать ещё раз.';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** Sign-in errors: plain text instead of raw exceptions (the raw text goes to the log). */
function signInError(error: unknown): string {
  const problem = describeProblem(error, OFFLINE_SIGN_IN_MESSAGE);
  if (problem.offline) console.warn('Sign-in request failed:', problem.technical);
  return problem.message;
}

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

/**
 * 0.8.3: the minute tick (and the return to the app) redraws only the screens that read the clock («Сегодня», the
 * attendance screen) through <Ticking>, not the whole app: heavy screens («Оплаты») used to freeze once a minute.
 */
const clockListeners = new Set<() => void>();
function tickClock() { clockListeners.forEach(listener => listener()); }
function Ticking({ render }: { render: () => React.ReactNode }) {
  const [, setMinute] = useState(0);
  useEffect(() => {
    const listener = () => setMinute(n => n + 1);
    clockListeners.add(listener);
    return () => { clockListeners.delete(listener); };
  }, []);
  return <>{render()}</>;
}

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
  const [phase, setPhase] = useState<'loading' | 'connect' | 'login' | 'invite' | 'pin' | 'setupPin' | 'ready' | 'otherTab'>('loading');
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
  /** 0.8.1: «Открыть распределение по группам» from a card opens the athletes tab on that athlete and hall. */
  const [athletesFocus, setAthletesFocus] = useState<AthletesFocus | null>(null);
  useEffect(() => { if (tab !== 'athletes') setAthletesFocus(null); }, [tab]);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [onlineError, setOnlineError] = useState('');
  /** Why the last manual sync failed (banner on the main screens); the raw text is shown only under «Подробнее». */
  const [syncProblem, setSyncProblem] = useState<ProblemInfo | null>(null);
  const [problemDetail, setProblemDetail] = useState(false);
  /** Federation theme kept after «Выйти из аккаунта», used to colour the sign-in screens. */
  const [savedTheme, setSavedTheme] = useState<Federation | null>(null);
  const [form, setForm] = useState<FormKind | null>(null);
  const [formInit, setFormInit] = useState<FormInit>({});
  const [formOpenCount, setFormOpenCount] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [selectedLesson, setSelectedLesson] = useState('');
  const [selectedCompetition, setSelectedCompetition] = useState('');
  const [selectedCamp, setSelectedCamp] = useState('');
  /** Bumped on every manual refresh: the update banner asks the server for a new version again. */
  const [updateCheckKey, setUpdateCheckKey] = useState(0);
  /** 0.8.7: sign-in from a new device waits for the second factor («Подтвердите вход»). */
  const [challenge, setChallenge] = useState<{ challenge: LoginChallenge; deviceId: string } | null>(null);
  /** 0.8.7: the server refused this old version at sign-in (426). */
  const [updateRequired, setUpdateRequired] = useState(false);
  /** 0.8.7: bumped on start, return to the app and after each sync: ask for sign-ins waiting for approval here. */
  const [loginCheckKey, setLoginCheckKey] = useState(0);
  const syncLock = useRef(false);
  /** A silent sync was requested while another sync was running: run one more afterwards. */
  const syncAgain = useRef(false);
  const dataRef = useRef<AppData | null>(data);
  dataRef.current = data;
  const refreshRef = useRef<(current: AppData, silent?: boolean) => Promise<void>>(async () => {});
  const silentRefresh = useRef<ReturnType<typeof createTrailingDebounce> | null>(null);
  if (!silentRefresh.current) silentRefresh.current = createTrailingDebounce(() => {
    const current = dataRef.current;
    if (current) void refreshRef.current(current, true);
  }, SILENT_REFRESH_DELAY_MS);
  useEffect(() => () => silentRefresh.current?.cancel(), []);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  /** 0.8.2: after a failed sync with changes still on the phone, one more silent sync after 30 s, 1, 2, then every 5 min. */
  const retry = useRef<ReturnType<typeof createSyncRetry> | null>(null);
  if (!retry.current) retry.current = createSyncRetry(() => {
    const current = dataRef.current;
    if (current && phaseRef.current === 'ready') void refreshRef.current(current, true);
  });
  // Android back: pop the stack first, then return to «Сегодня», then let Android leave the app.
  const nav = useNavigationStack(() => { if (phase === 'ready' && tab !== 'today') { setTab('today'); return true; } return false; });
  // Error reports name the current screen and scrub the names and contacts found in the data on the phone.
  configureErrorReporting({ collections: () => dataRef.current?.collections, screen: () => nav.current?.name || tab });

  // Federation colours: of the loaded data, or kept after «Выйти из аккаунта» for the sign-in screens.
  const theme = useResolvedTheme(appearance.appearance, data?.federation || savedTheme);
  const { accent, colors } = theme;
  const s = useStyles(theme);
  const collections = data?.collections || {};

  useEffect(() => { (async () => {
    // Web: the server of a ?server= link (only this same site), else this site; the parameter leaves the address bar (native: null).
    const launch = launchServer();
    try {
      const session = await getSession();
      if (!session) {
        // After «Выйти из аккаунта» the server address and the federation theme stay: go straight to sign-in.
        const savedServer = await getServer();
        if (!savedServer) {
          if (launch) { try { setServer(normalizeServerUrl(launch)); setPhase('login'); return; } catch { setServerInput(launch); } }
          setPhase('connect'); return;
        }
        setServer(savedServer);
        try { await openLocal(); setSavedTheme(await readSavedFederation()); } catch { /* The theme is optional. */ }
        setPhase('login');
        return;
      }
      setServer(session.base);
      await openLocal();
      const profile = await readProfile();
      if (!profile) { setPhase('login'); return; }
      const start = startPhase(await hasPin(), PIN_REQUIRED_FOR_SAVED_SESSION);
      if (start === 'signedOut') {
        // Web: never resume a session without a PIN; sign in again (the federation colours stay).
        await forgetSessionWithoutPin();
        setSavedTheme(profile.federation); setPhase('login'); return;
      }
      setData(await loadData(profile.federation, profile.staff));
      setPhase(start);
    } catch (error) {
      console.warn('Opening the app failed:', error);
      // Web: the database is held by another tab of the browser — its own screen with «Обновить страницу».
      if (isOtherTabProblem(error)) { setOnlineError(asText((error as Error).message)); setPhase('otherTab'); return; }
      setOnlineError(signInError(error)); setPhase('connect');
    }
  })(); }, []);
  useEffect(() => { void cleanupReportCache().catch(() => {}); requestPersistentStorage(); registerOfflineShell(); }, []);

  const refresh = useCallback(async (current: AppData, silent = false) => {
    if (syncLock.current) { if (silent) syncAgain.current = true; return; }
    // A manual refresh sends everything now; the pending post-tap refresh is not needed any more.
    if (!silent) { silentRefresh.current?.cancel(); setUpdateCheckKey(n => n + 1); }
    syncLock.current = true;
    // 0.8.3: a failure after a stop() since now (sign-out, background, unmount) must not arm the retry again, and a
    // token renewed after a sign-out is not written back.
    const generation = retry.current?.generation;
    const epoch = sessionEpoch();
    const session = await getSession();
    if (!session) { syncLock.current = false; return; }
    setSyncing(true);
    const report = (error: unknown) => {
      const problem = describeProblem(error);
      console.warn('Sync failed:', problem.technical);
      setSyncProblem(problem); setProblemDetail(false);
    };
    // Error reports: server-side sync failures (not «no internet», not an expired token) and newly refused commands.
    const noteFailure = (error: unknown) => {
      if (!describeProblem(error).offline && (error as { status?: unknown } | null)?.status !== 401) void recordError('sync', error);
    };
    // 0.8.2: after a failure the counts follow what did reach the server, and changes still waiting are retried later.
    // 0.8.3: only when the failure may pass by itself (no connection, 5xx); «Доступ отозван» and other 4xx are not repeated.
    const failed = async (error: unknown) => {
      try {
        const local = await loadData(current.federation, current.staff);
        setData(local);
        if (local.outbox.length && retryableSyncError(error) && AppState.currentState !== 'background') retry.current?.failed(generation);
      } catch (reloadError) { console.warn('Reloading local data failed:', reloadError); }
    };
    const synced = (next: AppData, token: string) => {
      retry.current?.stop();
      setData(next); setSyncProblem(null);
      const known = new Set(current.conflicts.map(conflict => conflict.id));
      const refused = next.conflicts.filter(conflict => !known.has(conflict.id));
      if (refused.length) void recordError('sync', new Error(conflictSummary(refused)));
      // 0.8.0: a change the server refused because of the tariff is told at once (it also stays in «Требуют решения»).
      const tariff = newLicenseConflicts(current.conflicts, next.conflicts);
      if (tariff.length) showAlert('Лимит тарифа', [...new Set(tariff.map(c => c.result.error || 'Сервер не принял изменение из-за ограничений тарифа.'))].join('\n\n'));
      void flushErrors(session.base, token);
      setLoginCheckKey(n => n + 1);
    };
    try { synced(await synchronize(session.base, session.token, current, { manual: !silent }), session.token); }
    catch (error) {
      if ((error as Error & { status?: number }).status === 401 && session.refreshToken) {
        try { const renewed = await refreshToken(session.base, session.refreshToken, epoch); await saveSession(session.base, renewed.token, renewed.refreshToken, epoch); synced(await synchronize(session.base, renewed.token, current, { manual: !silent }), renewed.token); } catch (refreshError) { noteFailure(refreshError); report(refreshError); await failed(refreshError); }
      } else { noteFailure(error); if (!silent) report(error); await failed(error); }
    }
    finally {
      setSyncing(false); syncLock.current = false;
      if (syncAgain.current) { syncAgain.current = false; silentRefresh.current?.schedule(); }
    }
  }, []);
  refreshRef.current = refresh;
  useEffect(() => { if (phase === 'ready' && data) void refresh(data, true); }, [phase]);
  // 0.8.2: back in the app (often with the connection back too): send what waits and redraw for the current time.
  useEffect(() => {
    let minute: ReturnType<typeof setInterval> | null = null;
    const tick = tickClock;
    const startClock = () => { if (minute === null) minute = setInterval(tick, CLOCK_TICK_MS); };
    const stopClock = () => { if (minute !== null) clearInterval(minute); minute = null; };
    let last = AppState.currentState;
    if (last !== 'background') startClock();
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active' && last !== 'active') {
        tick(); startClock();
        const current = dataRef.current;
        if (current && phaseRef.current === 'ready') void refreshRef.current(current, true);
      } else if (next === 'background') { stopClock(); retry.current?.stop(); }
      last = next;
    });
    // Web: the browser reports that the connection is back.
    const offOnline = onBrowserOnline(() => {
      const current = dataRef.current;
      if (current && phaseRef.current === 'ready') void refreshRef.current(current, true);
    });
    return () => { subscription.remove(); offOnline(); stopClock(); retry.current?.stop(); };
  }, []);
  useEffect(() => {
    if (!selectedLesson.startsWith('local:') || (data?.collections.lessons || []).some(lesson => sameId(lesson.id, selectedLesson))) return;
    void getMeta(`idmap:${selectedLesson}`).then(mapped => { if (mapped) setSelectedLesson(current => current === selectedLesson ? mapped : current); });
  }, [data, selectedLesson]);

  async function connect() { try { setServer(normalizeServerUrl(serverInput)); setOnlineError(''); setPhase('login'); } catch (error) { setOnlineError(asText((error as Error).message)); } }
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
    if (isOtherTabProblem(error)) { setOnlineError(asText((error as Error).message)); setPhase('otherTab'); return; }
    if ((error as { status?: number } | null)?.status === 426) {
      setUpdateRequired(true);
      setOnlineError(Platform.OS === 'web' ? 'Открыта старая версия приложения. Обновите страницу, чтобы войти.' : 'Обновите приложение, чтобы войти.');
      return;
    }
    setOnlineError(signInError(error));
  }
  /** 426 at sign-in: Android opens the published APK link, the browser reloads the page (the new version). */
  function updateApp() {
    if (Platform.OS === 'web') { reloadPage(); return; }
    void fetchAppVersion(server).then(info => info ? Linking.openURL(info.downloadUrl) : Promise.reject(new Error('no release')))
      .catch(() => showAlert('Обновите приложение', 'Ссылку на новую версию TKDapp можно получить у руководителя или администратора федерации.'));
  }
  /**
   * 0.8.7: the server answered «Устройство отключено» (signed out from another device, by the administrator, or a copy
   * of the session was used): sign out here at once. Web: the data are deleted from the browser too.
   */
  const deviceDisabledRef = useRef(false);
  async function signOutDisabledDevice(message: string) {
    const federation = dataRef.current?.federation || null;
    await settleSync();
    // The session and the PIN always go. The account's data are deleted only when nothing waits to be sent (web too):
    // unsent changes stay on this device until the same account signs in again and sends them.
    try { await forgetSessionWithoutPin(); }
    catch (error) { console.warn('Signing out a disabled device failed:', error); }
    const left = await readUnsent().catch(() => []);
    setSavedTheme(federation);
    leaveToSignIn('login');
    setOnlineError(disabledDeviceText(message, left.length));
  }
  const signOutDisabledRef = useRef(signOutDisabledDevice);
  signOutDisabledRef.current = signOutDisabledDevice;
  useEffect(() => {
    configureDeviceDisabled(message => {
      if (deviceDisabledRef.current || !['ready', 'pin', 'setupPin'].includes(phaseRef.current)) return;
      deviceDisabledRef.current = true;
      // After the request that reported it: the sync running now has to finish first (settleSync waits for it).
      setTimeout(() => { void signOutDisabledRef.current(message).finally(() => { deviceDisabledRef.current = false; }); }, 0);
    });
    return () => configureDeviceDisabled(null);
  }, []);
  /** Best effort: ends this device's session on the server too; offline it simply expires there. */
  async function endServerSession(): Promise<() => void> {
    const session = await getSession().catch(() => null);
    return () => { if (session?.refreshToken) void logout(session.base, session.refreshToken).catch(() => undefined); };
  }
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
  async function add(type: string, payload: Record<string, unknown>, entity?: Entity, onQueued?: (commandId: string) => void) {
    if (!data) return;
    // 0.8.0 offline pre-check against the cached tariff (the server stays authoritative and checks again).
    const refusal = licenseRefusal(data.license, type, payload, data.collections, data.outbox);
    if (refusal) { showAlert('Лимит тарифа', refusal); throw new Error(refusal); }
    const command = newCommand(type, payload, entity?.id, entity?.version);
    // Show the change at once (e.g. the attendance tick) while the phone writes it; undone below if the write fails.
    setData(current => current ? { ...current, outbox: [...current.outbox, command] } : current);
    try { await queueCommand(command); }
    catch (error) {
      console.warn('Saving a change on the phone failed:', error);
      setData(current => current ? { ...current, outbox: current.outbox.filter(item => item.id !== command.id) } : current);
      // Many callers fire and forget, so the person is told here; the error still reaches callers with their own message.
      showAlert('Не сохранилось', SAVE_FAILED);
      throw new Error(SAVE_FAILED);
    }
    onQueued?.(command.id);
    // The change is safely queued now; a failed reload must not look like a failed save.
    try { setData(await loadData(data.federation, data.staff)); } catch (error) { console.warn('Reloading local data failed:', error); }
    // Send after a short pause, so a burst of taps goes to the server in one sync.
    silentRefresh.current?.schedule();
  }
  const attendanceView = selectAttendance(collections, data?.outbox || [], data?.idMappings, selectedGroup, selectedLesson);
  const selectedPoint = (collections.points || []).find(p => sameId(p.id, attendanceView.selectedGroupEntity?.pointId));
  const selectedClubId = selectedPoint?.clubId || collections.clubs?.[0]?.id;
  function startScanner() { prepareQrScanner(); setScanner(true); if (!cameraPermission?.granted) void requestCameraPermission(); }
  /** Stops the post-tap sync and waits for a running one, so nothing writes this account's data back afterwards. */
  async function settleSync() {
    silentRefresh.current?.cancel(); retry.current?.stop();
    while (syncLock.current) await wait(100);
    await syncIdle();
  }
  function leaveToSignIn(nextPhase: 'login' | 'connect') {
    nav.reset(); setData(null); setTab('today'); setSelectedGroup(''); setSelectedLesson(''); resetTrainingFilters();
    // The next person must not see the previous user's e-mail, password or PIN.
    setEmail(''); setPassword(''); setPin(''); setOnlineError(''); setSyncProblem(null);
    setPhase(nextPhase);
  }
  /** «Сменить федерацию»: deletes everything, including the server address and the theme. */
  async function changeFederation() {
    await settleSync();
    const endSession = await endServerSession();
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
    try { await signOutAccount(); endSession(); }
    catch (error) {
      if (error instanceof UnsentChangesError) {
        if (data) void loadData(data.federation, data.staff).then(setData).catch(() => {});
        showAlert('Есть неотправленные изменения', `Ещё не отправлено: ${error.count}. Отправьте их, затем выйдите.`);
      } else showAlert('Не удалось выйти', describeProblem(error).message);
      return;
    }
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
  async function showLinkCode(familyId: string | number) {
    const session = await getSession();
    if (!session) return;
    try { const result = await guardianLinkCode(session.base, session.token, familyId); showAlert('Код для родителя', `Попросите родителя написать в сообщения сообщества VK: КОД ${result.code}\nКод действует 15 минут.`); }
    catch (error) { showAlert('Не удалось получить код', describeProblem(error, 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.').message); }
  }
  async function invite(entry: Entity) {
    const session = await getSession();
    if (!session) return;
    try { const results = await inviteGuardian(session.base, session.token, entry.id); showAlert(results.every(r => r.status === 'sent') ? 'Приглашение отправлено' : 'Проверьте доставку', results.map(r => r.error || r.status).join('\n')); }
    catch (error) { showAlert('Не удалось отправить приглашение', asText((error as Error).message)); }
  }
  function openForm(kind: FormKind, init: FormInit = {}) { setFormInit(init); setForm(kind); setFormOpenCount(n => n + 1); }
  function selectGroup(groupId: string) { setSelectedGroup(groupId); setSelectedLesson(''); }
  /** Opens the «Новый спортсмен» wizard, starting from the hall and group selected on the attendance screen, if any. */
  function openAddAthlete() {
    const group = selectedGroup ? (collections.groups || []).find(g => sameId(g.id, selectedGroup)) : undefined;
    nav.navigate(group ? { name: 'addAthlete', groupId: asText(group.id), ...(group.pointId == null ? {} : { pointId: asText(group.pointId) }) } : { name: 'addAthlete' });
  }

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
    updateAction={updateRequired && phase === 'login' ? { title: Platform.OS === 'web' ? 'Обновить страницу' : 'Скачать новую версию', onPress: updateApp } : undefined}
    serverInput={serverInput} setServerInput={setServerInput} email={email} setEmail={setEmail} password={password} setPassword={setPassword} pin={pin} setPin={setPin}
    onConnect={() => void connect()} onScan={startScanner} onSignIn={() => void signIn()} onInvite={() => { setOnlineError(''); setPhase('invite'); }} onOtherServer={() => setPhase('connect')}
    onPin={() => void (phase === 'setupPin' ? configurePin() : unlock())} onReset={() => void changeFederation()}
    scanner={scanner} cameraGranted={!!cameraPermission?.granted} onCloseScanner={() => setScanner(false)}
    onScanned={value => { setServerInput(value); setScanner(false); try { setServer(normalizeServerUrl(value)); setPhase('login'); setOnlineError(''); } catch (error) { setOnlineError(asText((error as Error).message)); } }} /></UiThemeProvider>;

  const reload = () => loadData(data.federation, data.staff).then(setData);
  const navItems: Array<NavItem<Tab>> = [
    { key: 'today', label: 'Сегодня', icon: 'today' },
    { key: 'athletes', label: 'Спортсмены', icon: 'athletes' },
    { key: 'payments', label: 'Оплаты', icon: 'payments' },
    { key: 'events', label: 'Турниры', icon: 'events' },
    { key: 'more', label: 'Ещё', icon: 'more', badge: data.conflicts.length || undefined },
  ];

  function renderRoute(route: Route): React.ReactNode {
    if (!data) return null;
    switch (route.name) {
      case 'attendance': return <Ticking render={() => <AttendanceScreen data={data} view={selectAttendance(collections, data.outbox, data.idMappings, selectedGroup, selectedLesson)}
        onSelectGroup={selectGroup} onSelectLesson={setSelectedLesson} add={add} openForm={openForm} onBack={nav.back} />} />;
      // «Отправить ещё раз» puts the change back into the queue and sends it (before, it waited for a manual sync).
      case 'sync': return <SyncScreen data={data} syncing={syncing} onSync={() => void refresh(data)} onBack={nav.back}
        onRetry={c => void retryConflict(c).then(reload).then(() => silentRefresh.current?.schedule()).catch(error => showAlert('Не получилось', describeProblem(error).message))}
        onDiscard={c => void discardConflict(c.id).then(reload).catch(error => showAlert('Не получилось', describeProblem(error).message))} />;
      case 'setup': return <SetupScreen data={data} server={server} onChanged={async () => { await refresh(data); }} onBack={nav.back} />;
      case 'theme': return <ThemeScreen data={data} onBack={nav.back} onChanged={async theme => { setData(current => current ? { ...current, federation: theme } : current); await saveProfile(theme, data.staff, data.cursor); while (syncLock.current) await new Promise(resolve => setTimeout(resolve, 100)); await refresh({ ...data, federation: theme }); }} />;
      case 'reports': return <ReportsScreen collections={data.collections} role={data.staff.role} staffId={data.staff.id} accent={accent} onBack={nav.back} />;
      case 'federationReports': return <FederationReportsScreen onBack={nav.back} />;
      case 'account': return <AccountScreen data={data} server={server} syncing={syncing} onSync={() => void refresh(data)} onSignOut={() => void changeFederation()}
        onLogout={() => void signOutOfAccount()} onSendAndLogout={() => void sendThenSignOut()} onOpenSecurity={() => nav.navigate({ name: 'security' })} onOpenAppearance={() => nav.navigate({ name: 'appearance' })} onBack={nav.back} />;
      case 'appearance': return <AppearanceScreen appearance={appearance.appearance} federation={data.federation} onChange={appearance.change} onBack={nav.back} />;
      case 'security': return <SecurityScreen onBack={nav.back} />;
      case 'staff': return <StaffScreen base={server} role={data.staff.role} collections={data.collections} accent={accent} staffId={data.staff.id} staffName={data.staff.fullName} onCommand={(type, payload) => add(type, payload)} onChanged={async () => { await refresh(data); }} onBack={nav.back}
        pending={data.outbox.filter(command => !data.applied?.includes(command.id))} />;
      case 'athlete': return <AthleteCard key={String(route.athleteId)} athleteId={route.athleteId} collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back}
        onRequestVkCode={familyId => void showLinkCode(familyId)} onOpenGroupAssignment={athlete => { setAthletesFocus(athletesFocusFor(data.collections, athlete)); nav.reset(); setTab('athletes'); }}
        onOpenProfile={athleteId => nav.navigate({ name: 'athleteProfile', athleteId })} />;
      case 'acceptPayment': return <AcceptPaymentScreen key={`${route.athleteId}:${route.period || ''}`} athleteId={route.athleteId} initialPeriod={route.period} collections={data.collections} role={data.staff.role} add={add} onBack={nav.back} />;
      case 'equipmentSale': return <EquipmentSaleScreen key={String(route.athleteId ?? '')} athleteId={route.athleteId} collections={data.collections} role={data.staff.role} add={add} onBack={nav.back} />;
      case 'addAthlete': return <AddAthleteWizard collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onDone={nav.back} onCancel={nav.back} initialPointId={route.pointId} initialGroupId={route.groupId} />;
      case 'unassigned': return <UnassignedAthletes collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} pending={pendingNewAthletes(data.outbox, data.applied)} onOpenAthlete={athleteId => nav.navigate({ name: 'athlete', athleteId })} onBack={nav.back} />;
      case 'register': return <RegisterScreen collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} staffId={data.staff.id} onBack={nav.back} />;
      case 'athleteProfile': {
        const athlete = (data.collections.athletes || []).find(row => sameId(row.id, route.athleteId));
        return athlete ? <AthleteProfileForm key={String(route.athleteId)} athlete={athlete} collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} staffId={data.staff.id} onBack={nav.back} /> : null;
      }
      case 'application': return <ApplicationScreen key={`${String(route.eventId)}:${route.clubId || ''}`} eventId={route.eventId} clubId={route.clubId} collections={data.collections} role={data.staff.role} accent={accent} onBack={nav.back}
        onOpenEntry={entryId => nav.navigate({ name: 'entryEditor', entryId })} staff={data.staff} onCommand={add} onChanged={async () => { await refresh(data); }} />;
      case 'federationApplication': return <FederationApplicationScreen key={String(route.eventId)} eventId={route.eventId} collections={data.collections} accent={accent} federationName={data.federation.name}
        staff={data.staff} onCommand={add} onBack={nav.back} onOpenClub={clubId => nav.navigate({ name: 'application', eventId: route.eventId, clubId })} />;
      case 'entryEditor': return <EntryEditorScreen key={String(route.entryId)} entryId={route.entryId} collections={data.collections} role={data.staff.role} accent={accent} onCommand={add} onBack={nav.back}
        onOpenProfile={athleteId => nav.navigate({ name: 'athleteProfile', athleteId })} />;
      case 'results': return <ResultsScreen key={String(route.eventId)} eventId={route.eventId} collections={data.collections} role={data.staff.role} staff={data.staff} accent={accent} onCommand={add} onBack={nav.back} />;
      case 'appVersionAdmin': return <AppVersionAdmin base={server} onBack={nav.back} />;
      case 'daysOff': return <DaysOffScreen collections={data.collections} role={data.staff.role} onCommand={add} onBack={nav.back} />;
      case 'license': return <LicenseScreen license={data.license || null} onBack={nav.back} />;
      case 'about': return <AboutScreen data={data} server={server} syncing={syncing} onBack={nav.back} />;
      case 'clientErrors': return <ClientErrorsScreen base={server} onBack={nav.back} />;
      default: return null;
    }
  }

  // Changes the server already applied (waiting only for the next snapshot) are not «unsent».
  const unsent = unsentCount(data);
  const status = syncing ? { text: 'Отправляем…', dot: colors.info } : data.conflicts.length ? { text: `Требуют решения: ${data.conflicts.length}`, dot: colors.danger } : unsent ? { text: `Не отправлено: ${unsent}`, dot: '#C98A12' } : { text: 'Всё отправлено', dot: colors.success };

  return <UiThemeProvider theme={theme}><NavigationProvider value={nav}><LicenseContext.Provider value={{ license: data.license || null, outbox: data.outbox }}>
    <View style={[s.app, webColumn, webColumn && windowSize.width > WEB_MAX_WIDTH && s.webColumnFramed]}>
      <ThemeStatusBar />
      <View style={{ flex: 1 }} importantForAccessibility={nav.current ? 'no-hide-descendants' : 'auto'}>
        <View style={[s.topBar, { paddingTop: insets.top + 8, paddingLeft: insets.left + 16, paddingRight: insets.right + 12 }]}>
          {data.federation.logoUrl ? <Image source={{ uri: data.federation.logoUrl }} style={s.logo} accessibilityIgnoresInvertColors /> : <View style={[s.logo, { backgroundColor: accent }]}><Text style={{ color: foregroundOn(accent), fontWeight: '800', fontSize: 12 }}>ТКД</Text></View>}
          <Text numberOfLines={1} style={s.brand}>{data.federation.name || 'Федерация'}</Text>
          <Pressable testID="sync-status-chip" accessibilityRole="button" accessibilityLabel={`${status.text}. Открыть отправку данных`} onPress={() => nav.navigate({ name: 'sync' })} style={({ pressed }) => [s.status, pressed && { opacity: .7 }]}>
            <View style={[s.statusDot, { backgroundColor: status.dot }]} />
            <Text style={s.statusText}>{status.text}</Text>
          </Pressable>
        </View>
        {syncProblem ? <View style={{ paddingHorizontal: 12 }}>
          <Notice tone="warning" title={syncProblem.offline ? 'Нет связи с сервером' : 'Не удалось обновить данные'}
            detail={`${syncProblem.offline ? 'Изменения сохранены на этом устройстве и отправятся позже.' : `${syncProblem.message} Изменения сохранены на этом устройстве.`} Нажмите, чтобы попробовать снова.`}
            onPress={() => void refresh(data)} />
          {syncProblem.technical ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: problemDetail }} onPress={() => setProblemDetail(value => !value)} style={s.detailToggle}>
            <Text style={s.detailToggleText}>{problemDetail ? 'Скрыть подробности' : 'Подробнее'}</Text>
          </Pressable> : null}
          {problemDetail ? <Text selectable style={s.detailText}>{syncProblem.technical}</Text> : null}
        </View> : null}
        {/* Update check: offline or unreachable means «no update», so it never blocks offline work. */}
        {/* Web: always the version on the server, there is no APK to update. */}
        {Platform.OS === 'web' ? null : <View style={{ paddingHorizontal: 12 }}><AppUpdateBanner base={server || null} refreshKey={updateCheckKey} /></View>}
        <ScrollView key={tab} style={{ flex: 1 }} contentContainerStyle={[s.page, { paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]} refreshControl={<RefreshControl refreshing={syncing} onRefresh={() => void refresh(data)} tintColor={accent} colors={[accent]} />} keyboardShouldPersistTaps="handled">
          {tab === 'today' ? <Ticking render={() => <TodayScreen data={data}
            onMarkAttendance={card => { setSelectedGroup(asText(card.lesson.groupId)); setSelectedLesson(id(card.lesson)); nav.navigate({ name: 'attendance' }); }}
            onOpenAttendance={() => { setSelectedLesson(''); nav.navigate({ name: 'attendance' }); }}
            onOpenUnassigned={() => nav.navigate({ name: 'unassigned' })}
            onOpenSync={() => nav.navigate({ name: 'sync' })}
            onNewAthlete={openAddAthlete}
            onOpenPayments={() => setTab('payments')}
            onOpenEvents={() => setTab('events')} />} /> : null}
          {tab === 'athletes' ? <AthletesScreen data={data} add={add} onAthletePress={a => nav.navigate({ name: 'athlete', athleteId: a.id })} onAddAthlete={openAddAthlete} onOpenUnassigned={() => nav.navigate({ name: 'unassigned' })} focus={athletesFocus} /> : null}
          {tab === 'events' ? <EventsScreen data={data} add={add} openForm={openForm} invite={invite} selectedCompetition={selectedCompetition} onSelectCompetition={setSelectedCompetition} selectedCamp={selectedCamp} onSelectCamp={setSelectedCamp} /> : null}
          {tab === 'payments' ? <PaymentsScreen data={data} add={add} openForm={openForm} onChanged={async () => { await refresh(data); }} /> : null}
          {tab === 'more' ? <MoreScreen data={data} navigate={nav.navigate} server={server} /> : null}
        </ScrollView>
        <BottomNav items={navItems} active={tab} onChange={setTab} />
      </View>

      {nav.current ? <KeyboardAvoidingView style={s.overlay} behavior="padding">
        {/* «padding» on Android too: with edge-to-edge the window is not resized for the keyboard. */}
        {selfScrollingRoutes.has(nav.current.name)
          ? <View key={nav.depth} style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>{renderRoute(nav.current)}</View>
          : <ScrollView key={nav.depth} style={{ flex: 1 }} contentContainerStyle={[s.page, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 32, paddingLeft: insets.left + 16, paddingRight: insets.right + 16 }]} keyboardShouldPersistTaps="handled">
            {renderRoute(nav.current)}
          </ScrollView>}
      </KeyboardAvoidingView> : null}

      <EntryForms form={form} openCount={formOpenCount} init={formInit} onClose={() => setForm(null)} collections={collections}
        selectedGroupEntity={attendanceView.selectedGroupEntity} groupRoster={attendanceView.groupRoster} selectedClubId={selectedClubId} role={data.staff.role}
        onSelectGroup={selectGroup} add={add} onLessonQueued={setSelectedLesson} />
      {/* 0.8.7: «Вход в ваш аккаунт с нового устройства… Это вы?» */}
      <LoginRequestPrompt checkKey={loginCheckKey} />
    </View>
  </LicenseContext.Provider></NavigationProvider></UiThemeProvider>;
}

const useStyles = makeStyles(({ colors }) => ({
  app: { flex: 1, backgroundColor: colors.page },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10, backgroundColor: colors.page },
  logo: { width: 36, height: 36, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  brand: { flex: 1, color: colors.ink, fontSize: type.body, fontWeight: '800' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  statusText: { color: colors.ink, fontSize: 13, fontWeight: '700' },
  page: { paddingTop: space.s, paddingBottom: space.xxl + 8 },
  detailToggle: { alignSelf: 'flex-start', minHeight: 40, justifyContent: 'center', paddingHorizontal: 4 },
  detailToggleText: { color: colors.muted, fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
  detailText: { color: colors.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 4, paddingBottom: 6 },
  webColumnFramed: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.line },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.page, zIndex: 10, elevation: 20 },
}));
