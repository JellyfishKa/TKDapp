# Training management implementation plan

Goal: distribute existing athletes through club → school/hall → group/section, record athlete attendance and the trainer who conducted a lesson, and keep navigation above Android system controls.

Approved scope: the user accepted the hierarchy, multiple simultaneous groups per athlete, individual lessons as separate lessons, and both athlete and trainer marks.

Use existing clubs, training_points, training_groups, memberships, lessons and attendance. A school/hall is a training point; a section is a named group. Do not create parallel registries or duplicate athletes. Preserve account IDs, grants, payments, offline commands and existing password changes.

1. Fix navigation using real native safe-area insets; preserve top/auth behavior. Use the Expo-compatible package and verify dependency integration.
2. Add scoped athlete/group management UI with club/point/group filters, group roster, athlete search, unassigned filter for administrators, add/remove membership, and multiple groups per athlete. Keep coaches read-only for distribution. Project queued memberships and disable repeat edits to a pending membership until synchronized.
3. Keep athlete attendance and individual lesson creation, making selected lesson type and roster clear. Do not hide individual athletes merely because a current group membership changed.
4. Add `lesson.conducted` command with `{lessonId, conducted}` and lesson baseVersion. The server sets trainer identity and time from authenticated context, never trusts a supplied trainer ID, checks lesson scope and conflicts, and permits undo by the marking trainer or federation administrator. Return trainer name in scoped lesson snapshots. Add an idempotent mobile migration for nullable conducted_by/conducted_at and retain old-client compatibility.
5. Queue/project trainer marks offline; protect pending controls against rapid conflicting toggles. A newly queued lesson starts with server version 1 after create; preserve existing local-ID mapping. Only authorized staff can mark lessons in their scope.
6. Run regression tests for membership projection, scoped management, trainer identity/access/conflicts/idempotency and local lesson dependencies; run app typecheck, app tests and backend relevant suites. Independently review client and server changes.
7. Back up production before any additive mobile migration and deploy only the reviewed server changes. Verify existing site and mobile routes plus the new schema without creating test athletes/payments in production.
8. Bump app consistently to 0.1.3 / Android versionCode 4, build fresh signed release, independently verify manifest and previous signing certificate, and deliver dist/releases/TKDapp-0.1.3.apk. State device-testing limitations.

Acceptance: administrator can find an existing athlete and assign/remove group memberships without duplication; coaches can see their roster and mark attendance; an authorized trainer can mark/undo a conducted lesson and identity survives synchronization; group/individual views remain correct; bottom navigation avoids the OS gesture/three-button area; old local data and site behavior remain usable.

Verification and release record:
- Client: 50 tests and TypeScript passed after independent review and the stale individual-athlete selection fix.
- Backend: 74 tests passed, 13 existing tests skipped. Independent review found no backend blockers.
- Real PostgreSQL integration passed on a newly created local tkd_e2e database, including memberships/history, coach identity/undo/conflicts/replay and existing event/payment scenarios. The temporary database was removed after testing.
- Local base migration 018 tariff guard rejected init.sql's initial price fixture; testing used the successfully migrated existing site schema through 014 plus mobile migrations 015/016/017/019. No tariff source or production prices changed.
- Production: validated database dump, previous backend image and source saved at /home/sergej/tkdapp-release-20261019-013. Applied mobile migration 019 and rebuilt only backend; health200, public site200, unauthenticated mobile bootstrap401.
- Production inventory checked only in aggregate: 24 athletes, one club, one training point and one group.
- Launcher: official site logo packaged for the tkdrm.ru build. Automatic switching to arbitrary downloaded federation logos is not implemented; Android manifest icons require bundled resources.
- Final signed APK built at dist/releases/TKDapp-0.1.3.apk (120217702 bytes), version0.1.3/code4, SHA256 3E05A722F3E30B9FDA39C6966F91A32ADAF450194324B5FC16DFDE9EE03C68DA. Signature matches the previous APK.
- Installed successfully over the previous emulator app, launched to the preserved PIN screen without application runtime errors, and visually verified the federation logo in the Android launcher. Full authenticated UI/phone navigation inset checks remain manual because the preserved emulator profile requires its PIN.
