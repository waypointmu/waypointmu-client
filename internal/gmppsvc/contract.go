// SPDX-License-Identifier: GPL-3.0-or-later

package gmppsvc

// THE LIVE CONTRACT (the TypeScript client mirrors this one to one).
//
// Transport. The calls are "gmpp.*" methods of App.DiskCall (or its twin App.GmppCall, same
// dispatcher, refuses other methods) in the reply envelope of internal/diskbridge/contract.go:
//
//	{"ok":true,"data":<result>}   {"ok":false,"error":{"code":"...","message":"..."}}
//
// Only the File Manager caller (ModeOS) may use the game connection; a package caller gets "permission".
// A read-only caller gets "read-only" for everything that writes (sync apply, upload.run,
// games.save, init). Errors with no result use the codes of diskbridge plus: busy (the store file or
// a job id is in use), cancelled, no-session (no open game session), connection-lost.
//
// Long calls. fetch, sync, standing, upload.run, upload.verify and init take the common fields
//
//	{ "root":"<root id>", "dir":"<project folder, root-relative>",
//	  "session":"<session id>",   // default: the foreground session
//	  "id":"<job id>",            // default: generated; reuse while running is "busy"
//	  "timeoutMs":0,              // 0: none; ends the call like a cancel
//	  "marker":"think %s" }       // the capture marker template of a game without think
//
// run on their own goroutine (never the window's), behind the panic guard, and reply when done. Their
// data is always {"id","status","error?", ...fields}: status is "done", "cancelled",
// "connection-lost" or "error"; with a status other than "done" the fields hold what was reached
// (a fetch's summary, an upload's result to hand back as "resume"). A failure with nothing to show
// is an error reply instead.
//
// Progress. The Wails event "gmpp:progress" carries, per call, in order:
//
//	{"id","method","phase","done","total","current?","status?","at"(unix ms)}
//
// one "start", one "connect" pair (done 0 then 1, current: the session name), then the work's own
// phases ("fetch": objects done of total, current: the object being read; "sync"; "upload": steps
// done of total; "verify"; "init"), and last one "done" with status. done never decreases within a
// phase. The reply comes after the final event.
//
// gmpp.cancel {id} -> {"cancelled":true|false}   asks the call of that id (this caller's) to stop; a
// stopped call replies with status "cancelled" and its partial result, or the "cancelled" error when
// its worker does not answer within 5 s.
//
// Methods (project fields {root,dir} abbreviated P; objects are "#N"):
//
//	gmpp.session.current {}                      -> {"session": null | {id,name,host?,port?,state}}
//	gmpp.fetch   {P, objects?[], includeDump?}   -> {fetch: FetchSummary}
//	gmpp.sync    {P, apply?=false, adoptAdded?, dropInlineComments?, game?, base?, build?, includeDump?}
//	                                              -> {report: api.SyncReport, fetch: FetchSummary, applied: bool}
//	gmpp.standing{P, verifyWrites?, noText?, unchanged?, game?, base?, build?}
//	                                              -> {report: api.StandingReport, fetch: FetchSummary}
//	gmpp.upload.plan {P, argv?[], mincPath?, game?, onceAnchor?, chunkSize?, buildId?, trailer?,
//	                  recreate?{name:bool}, adopt?{name:"#N"}, passwords?{name:str}, session?}
//	                                              -> {planId, compiled:{commands,creates,diagnostics?,fatal?}, schedule: api.UploadSchedule}
//	                  (no game commands are sent; passwords stay in memory; the plan is kept 16 plans deep)
//	gmpp.upload.run {planId, game?, role?:"reference"|"test", record?=true with a game,
//	                  resume?: api.UploadResult, accept?{"<seq>":true}, continueOnError?, adoptSingle?,
//	                  errorPatterns?[]}             -> {result: api.UploadResult}
//	gmpp.upload.verify {P, game, build?, standing?} -> {report: api.VerifyReport}
//	gmpp.games.list {P}                           -> {games: api.GameProfile[]}
//	gmpp.games.get  {P, id}                       -> {game: api.GameProfile}            (not-found)
//	gmpp.games.save {P, game: api.GameProfile}    -> {game}                              (bad-request when invalid)
//	gmpp.init {root, dir, <one source>: dump:"text" | dumpPath:"file in the root" | fetch:true (+ objects) | snapshot:"id",
//	           objects?[], allInDump?, recipe?, group?, whole?, force?, allowLeftOut?, game?, style?, note?, storeName?}
//	                                              -> {result: api.InitResult, fetch?: FetchSummary}
//
// FetchSummary {requested[], fetched[], complete, problems[api.Problem], captures, commands, waitedMs,
// dumpBytes, notes?[], dump?}: the dump text only with includeDump; notes say how many lines hold an
// ESC byte or are not valid UTF-8 (the values are kept as the game sent them).
//
// The store (.murcs) is the project file's "store" (default ".murcs" in the project folder), opened
// per call under the caller's policy and closed after; two calls on one store: the second is "busy".
// A dry run (sync without apply, standing, verify, fetch) never writes a file or the store.
//
// What the engine must give. A session's quiet read is Engine.capture, unexported today; the app's
// host (app_gmpp.go) uses an Engine.Capture(world, cmds, session.CaptureOptions, done) when the engine
// exports one, and until then the calls that read the game reply "unsupported" (the dev host
// ConsoleHost runs the same flows against cobralaunch console).
