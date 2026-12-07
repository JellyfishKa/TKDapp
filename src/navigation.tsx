import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from './backHandler';

/*
 * Tiny in-app stack, rendered as a full-screen overlay above the tab screens.
 *
 *   const { navigate, back, current, depth, reset } = useNavigation();
 *   navigate({ name: 'athlete', athleteId: 42 });  // push a screen
 *   navigate({ name: 'acceptPayment', athleteId: 42, period: '2026-10-01' }); // «Принять оплату» за месяц
 *   navigate({ name: 'staff' });                    // «Тренеры и доступ»
 *   navigate({ name: 'reports' });                  // «Отчёты» (month report on the phone)
 *   navigate({ name: 'addAthlete' });               // «Новый спортсмен» wizard
 *   navigate({ name: 'unassigned' });               // «Без группы»
 *   navigate({ name: 'distribution', search: 'Иванов', pointId: '10' }); // «Распределить по группам»
 *   navigate({ name: 'register' });                 // «Ведомость»
 *   navigate({ name: 'athleteProfile', athleteId: 42 }); // «Профиль и аттестация»
 *   navigate({ name: 'event', eventId: 7 });        // one tournament or camp (0.9.1): steps, lists, «Ещё действия»
 *   navigate({ name: 'application', eventId: 7 });  // «Заявка и лист жеребьёвки»
 *   navigate({ name: 'application', eventId: 7, part: 'entries' }); // «1. Заявка» of the event screen ('sheet' = «2. Лист жеребьёвки»)
 *   navigate({ name: 'application', eventId: 7, clubId: '3' }); // one club's part (from the federation view)
 *   navigate({ name: 'federationApplication', eventId: 7 }); // «Общая заявка федерации» (admin)
 *   navigate({ name: 'entryEditor', entryId: 15 }); // disciplines of one athlete's entry
 *   navigate({ name: 'results', eventId: 7 });      // «Результаты» of a tournament (0.7.0)
 *   navigate({ name: 'appVersionAdmin' });         // «Обновление приложения» (admin)
 *   navigate({ name: 'daysOff' });                 // «Выходные и праздники» (club leader / admin)
 *   navigate({ name: 'priceList' });               // «Прайс» of the club (every role)
 *   navigate({ name: 'debtReminders' });           // «Напомнить об оплате» parents in VK (every role)
 *   navigate({ name: 'parentMessages' });          // «Сообщения родителей»: what parents wrote to the VK bot (every role, own groups)
 *   navigate({ name: 'duplicates' });              // «Возможные дубли» of athletes (every role)
 *   navigate({ name: 'athleteMerge', pairId: '12:40' }); // «Объединение записей» of one pair (reviewId: the administrator checks the payment)
 *   back();                                         // pop; no-op on an empty stack
 *   reset();                                        // drop every pushed screen (e.g. on sign-out)
 *   replaceStack(stack => [...stack.slice(0, -1), next]); // rewrite the stack at once (e.g. after an athlete merge)
 *
 * The Android hardware back button pops the stack first; when the stack is empty
 * it calls `onRootBack` (App switches to the «Сегодня» tab, then lets Android
 * close the app). App.tsx owns the stack (useNavigationStack); each route maps
 * to a screen in the `screens` table of src/shell/routes.tsx. To add a screen:
 * extend `Route` below, then add it to that table (its `RouteScreens` type makes
 * tsc ask for every route). Screens that scroll on their own (athlete card,
 * wizard, staff, reports…) are listed in `selfScrollingRoutes` there.
 */
export type Route =
  | { name: 'athlete'; athleteId: string | number }
  | { name: 'acceptPayment'; athleteId: string | number; period?: string }
  /** «Продажа экипировки»; without athleteId the screen asks to pick the athlete first. */
  | { name: 'equipmentSale'; athleteId?: string | number }
  | { name: 'addAthlete'; pointId?: string; groupId?: string }
  | { name: 'unassigned' }
  /** «Распределить по группам» (0.9.1, admin / club leader); the athlete card starts it at the athlete's name and hall. */
  | { name: 'distribution'; search?: string; clubId?: string; pointId?: string }
  /** «Ведомость» (draw-sheet data); coaches see their active members. */
  | { name: 'register' }
  /** Register profile and attestations of one athlete (from the athlete card). */
  | { name: 'athleteProfile'; athleteId: string | number }
  /** One tournament or camp (0.9.1), opened from a card of «Турниры»; a just created one by its `local:` id. */
  | { name: 'event'; eventId: string | number }
  /** «Заявка и лист жеребьёвки» of one tournament (0.4.0); `part` = the step of the event screen it was opened as. */
  | { name: 'application'; eventId: string | number; clubId?: string; part?: 'entries' | 'sheet' }
  /** «Общая заявка федерации» (0.6.0, administrator): all clubs, combined draw sheet and letter. */
  | { name: 'federationApplication'; eventId: string | number }
  /** One athlete's tournament application: disciplines, weight category, judging. */
  | { name: 'entryEditor'; entryId: string | number }
  /** «Результаты» of one tournament (0.7.0): places by discipline, medals, per-club table, results.xlsx. */
  | { name: 'results'; eventId: string | number }
  /** «Обновление приложения» (federation administrator). */
  | { name: 'appVersionAdmin' }
  /** «Выходные и праздники» (0.7.0, club leaders and the federation administrator). */
  | { name: 'daysOff' }
  /** «Прайс» (0.8.11, every role): the club's prices for parents; the administrator and club leaders edit it. */
  | { name: 'priceList' }
  /** «Напомнить об оплате» (0.9.0, every role): the VK bot reminds the parents of the athletes who owe for a month. */
  | { name: 'debtReminders'; familyId?: string; period?: string }
  | { name: 'parentMessages' }
  /** «Возможные дубли» (0.9.0, every role): records with the same surname, name and birth date. */
  | { name: 'duplicates' }
  /** «Объединение записей» (0.9.0) of one pair, online only; `reviewId` = the administrator decides a double payment. */
  | { name: 'athleteMerge'; pairId: string; reviewId?: string }
  /** «С какой записью объединить?» (0.9.1, administrator): picks the second record by name, then opens athleteMerge. */
  | { name: 'mergePick'; athleteId: string | number }
  /** «Тариф» (0.8.0): plan, usage against the limits, features. */
  | { name: 'license' }
  | { name: 'staff' }
  | { name: 'reports' }
  /** «О приложении» (0.8.0): version, last sync and its duration, waiting changes, last error. */
  | { name: 'about' }
  /** «Ошибки приложения» (0.8.0, federation administrator): error reports from all phones, grouped. */
  | { name: 'clientErrors' }
  | { name: 'federationReports' }
  | { name: 'attendance' }
  | { name: 'sync' }
  | { name: 'setup' }
  | { name: 'theme' }
  | { name: 'account' }
  /** «Оформление» (0.8.9): theme, colour and text size of this device only. */
  | { name: 'appearance' }
  /** «Безопасность» (0.8.7): devices with access to the account, authenticator app. */
  | { name: 'security' };

export type Navigation = {
  navigate: (route: Route) => void;
  back: () => void;
  reset: () => void;
  /** Rewrites the whole stack in one step (the merge replaces the cards of the merged records, src/athletes/mergeView.ts stackAfterMerge). */
  replaceStack: (change: (stack: Route[]) => Route[]) => void;
  current: Route | null;
  depth: number;
};

const NavigationContext = createContext<Navigation>({ navigate: () => {}, back: () => {}, reset: () => {}, replaceStack: () => {}, current: null, depth: 0 });

export function useNavigation(): Navigation { return useContext(NavigationContext); }

export function NavigationProvider({ value, children }: { value: Navigation; children: React.ReactNode }) {
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

/** Owns the stack state and the Android back button. `onRootBack` returns true when it handled the press. */
export function useNavigationStack(onRootBack?: () => boolean): Navigation & { stack: Route[] } {
  const [stack, setStack] = useState<Route[]>([]);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const rootBack = useRef(onRootBack);
  rootBack.current = onRootBack;

  const navigate = useCallback((route: Route) => setStack(current => [...current, route]), []);
  const back = useCallback(() => setStack(current => current.slice(0, -1)), []);
  const reset = useCallback(() => setStack([]), []);
  const replaceStack = useCallback((change: (stack: Route[]) => Route[]) => setStack(current => change(current)), []);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stackRef.current.length) { setStack(current => current.slice(0, -1)); return true; }
      return rootBack.current?.() ?? false;
    });
    return () => subscription.remove();
  }, []);

  const current = stack.length ? stack[stack.length - 1] : null;
  return useMemo(() => ({ navigate, back, reset, replaceStack, current, depth: stack.length, stack }), [navigate, back, reset, replaceStack, current, stack]);
}
