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
//	gmpp.session.current {refresh?=false}        -> {"session": null | Session}
//	                  Session {id,name,host?,port?,state, account?,dbref?,exempt?,canExamine?, identityError?}: the
//	                  identity (the game's answer to one probe, 3 commands against the quota) is read the first time
//	                  a connected session is asked about, kept per session (every call that connects refreshes it
//	                  for free) and sent again with refresh:true; a session that is not "connected" has none;
//	                  identityError says why a probe failed. exempt: God or the Builder power (no command burst).
//	gmpp.fetch   {P, objects?[], includeDump?}   -> {fetch: FetchSummary}
//	gmpp.sync    {P, apply?=false, adoptAdded?, dropInlineComments?, game?, base?, build?, includeDump?,
//	              units?["#N/ATTR",...], objects?["#N",...]}
//	                                              -> {report: api.SyncReport, fetch: FetchSummary, applied: bool}
//	                  units/objects restrict what is applied (a dry run: planned) to those attributes (the id of a
//	                  report item, the attribute in any case) and to every attribute of those objects; an item
//	                  matching either is taken, the others are classified as always and stay not applied
//	                  (items[].applied false). Both empty: everything. A unit that is no item of the report is the
//	                  reply status "error" with "no difference to apply for #N/ATTR ... (sync again)" and nothing
//	                  written; a malformed one is "bad-request".
//	gmpp.standing{P, verifyWrites?, noText?, unchanged?, game?, base?, build?}
//	                                              -> {report: api.StandingReport, fetch: FetchSummary}
//	gmpp.upload.plan {P, argv?[], mincPath?, game?, onceAnchor?, chunkSize?, buildId?, trailer?,
//	                  recreate?{name:bool}, adopt?{name:"#N"}, passwords?{name:str}, session?}
//	                                              -> {planId, compiled:{commands,creates,diagnostics?,fatal?}, schedule: api.UploadSchedule}
//	                  (no game commands are sent; passwords stay in memory; the plan is kept 16 plans deep)
//	gmpp.upload.run {planId, game?, role?:"reference"|"test", record?=true with a game,
//	                  resume?: api.UploadResult, accept?{"<seq>":true}, continueOnError?, adoptSingle?,
//	                  errorPatterns?[]}             -> {result: api.UploadResult, needsDecision: [seq], createStop: null | {name, candidates[]}}
//	                  needsDecision: the step (at most one: the run stops at the first) that may have run and is not
//	                  idempotent: send it again with accept:{"<seq>":true} and resume:result, or leave it. [] when
//	                  nothing waits for a decision. createStop: the creation that could not be bound (an object that
//	                  might be it is in candidates: adopt it in the plan, or recreate). The error text is "error".
//	gmpp.upload.verify {P, game, build?, standing?} -> {report: api.VerifyReport}
//	gmpp.games.list {P}                           -> {games: api.GameProfile[]}
//	gmpp.games.get  {P, id}                       -> {game: api.GameProfile}            (not-found)
//	gmpp.games.save {P, game: api.GameProfile}    -> {game}                              (bad-request when invalid)
//	gmpp.init {root, dir, <one source>: dump:"text" | dumpPath:"file in the root" | fetch:true (+ objects) | snapshot:"id",
//	           objects?[], allInDump?, recipe?, group?, whole?, force?, allowLeftOut?, game?, style?, note?, storeName?}
//	                                              -> {result: api.InitResult, fetch?: FetchSummary}
//
// The project calls (no game; any caller; writes need a caller that may write, else "read-only").
// Project fields P = {root, dir}; "unit" is a compiled unit's number (UnitInfo.id), a file name is
// root-relative to dir. Plan ids are numbers, kept 16 deep by the open project until it changes.
//
//	gmpp.info     {P}                              -> api.Info {dir?,roots[],files,compiledFiles,units,attributeSets,overridden,objects,
//	                                                   attributeNames,references,edges,findings,commandUnits,unitsThatDidNotParse,
//	                                                   preprocessorDiagnostics,errors?[]}
//	gmpp.units    {P, file?}                       -> {generation, units: UnitInfo[]}
//	                  UnitInfo {id,root,entry,object?,attr?,key?,kind,file?,line?,endLine?,overridden?,macros?[],includedFrom?[]}
//	gmpp.unit     {P, unit | file+line}            -> {unit: UnitInfo, text: "what is sent to the game", spans: Span[]}   (not-found)
//	                  Span {file,start,end,line,endLine}: byte offsets in the file, lines 1-based
//	gmpp.outline  {P, file?}                       -> {generation, files: [{file, items: [{unit,kind,object?,attr?,line,endLine?,overridden?}]}]}
//	                  the units by the file they start in, files by name, items in line order
//	gmpp.spans    {P, unit}                        -> {unit, spans: Span[]}
//	gmpp.folds    {P, file}                        -> {file, folds: FoldRange[]}    FoldRange {file,start,end,line0,line1,depth,kind,unit}
//	gmpp.refs     {P, name}                        -> {name, count, references: Reference[]}   name: ATTR or OBJECT/ATTR
//	                  Reference {unit,label,file?,line?,mode,status,text,target?,certainty,start,end}
//	gmpp.reload   {P, files[]}                     -> api.FileUpdate {update, diagnostics[], generation}   re-reads from disk, drops unsaved text
//	gmpp.reloadAll{P}                              -> api.FileUpdate (diagnostics [])
//	gmpp.format.range {text, from, to, cursors?[], options?: api.FormatOptions}
//	                                              -> api.FormatResult {text,changed,messages[],cursorsAfter[],mapOk,folds[]}   pure;
//	                  only the lines holding bytes from..to are laid out (from == to: a cursor); cursors are byte
//	                  offsets in text, cursorsAfter their places in the result (mapOk false: no map)
//	gmpp.add      {root, dir, objects[]}           -> {added[], alreadyTracked, objects[]}   atomic write of gmpp-project.json; "#N" or "N";
//	                  a folder with no project file gets one. A later call on the project opens it again (unsaved text
//	                  held by the project is dropped: send it again with updateFile).
//	gmpp.remove   {root, dir, objects[]}           -> {removed[], notTracked[], objects[]}
//	gmpp.config.get {P}                            -> {config: api.Config {roots?,defines?,include?,game?,style?,store?,exclude?,
//	                                                   extensions?,objects?,protect?,recipe?}}
//	gmpp.config.set {P, config}                    -> "unsupported" until gmpp api has SetConfig (TODO); gmpp.add/remove change the objects
//	gmpp.store.snapshots {P}                       -> {store: bool, snapshots: SnapshotInfo[], refs: Ref[]}
//	                  SnapshotInfo {id,counter,parent?,created?,source?,objects,coverage:"whole"|"objects"}; Ref {name,id}; store false: lists empty
//	gmpp.store.diff {P, a, b, detail?=false}       -> {diff: SnapshotDiff {a,b,added[],removed[],changed[],unchanged,attrs?}}   (not-found: no store)
//	                  ObjectChange {key,a?,b?}; attrs[key] = {added?[],removed?[],changed?[]} (attribute names) only with detail
//	gmpp.base.show  {P, game?, log?}               -> {store: bool, base: api.BaseInfo {game,ref,set,id?,coverage?,objects} | null, log?: BaseMove[]}
//	                  game: default the project file's, else "default". BaseMove {n,from,to,note?,fromCoverage?,toCoverage?,allowedShrink?}
//	gmpp.base.advance {P, game?, to, allowShrink?, note?}   -> {result: {game,from?,to,fromCoverage?,toCoverage,shrunk?,n}}   write; a target
//	                  that covers less than the base is code "gmpp" (the message says what would be lost) unless allowShrink; "not-found" with no store
//
// The long project calls take the common job fields {id?, timeoutMs?} (no session), run as jobs with
// the "gmpp:progress" events (start, one phase 0/1 then 1/1, done; "check", "dead" or "plan", plan's
// current is the name) and gmpp.cancel; they reply {id, status, ...}. The library call itself cannot
// be interrupted: a cancel replies "cancelled" (within the grace) and the worker ends alone.
//
//	gmpp.project.check {P, confidence?, kind?}     -> {id,status, count, diagnostics: Diagnostic[]}   as `gmpp project check`
//	                  Diagnostic {kind,severity,confidence?,message,file?,line?,unit,label?,start,end}
//	gmpp.dead          {P, mentioned?}             -> {id,status, count, diagnostics: Diagnostic[], refused: Refusal[]}
//	gmpp.rename.plan   {P, from, to, object?}      -> {id,status, plan: Plan}     object "#N" when several define the name
//	gmpp.values.plan   {P, sets:[{unit, add?, value}], dropComments?} -> {id,status, plan: Plan}   unit: the compiled unit whose value
//	                  is replaced; add: the unit is the one after which "&ADD obj=value" is written
//	gmpp.format.plan   {P, style?}                 -> {id,status, plan: Plan}     style: a preset or file; default the project's
//	                  Plan {id:number, pass, edits?[], patches?[{file,start,end,old,new,unit,line?}], refused?[Refusal], notes?[],
//	                  diagnostics?[], references?[], verified:bool, verifyError?, units?, changed?, files?, unsure?, unsureUnits?[Refusal],
//	                  commentsDropped?[{unit,comments[]}], diff?: "unified diff of the patches"}; Refusal {kind,unit,file?,line?,text?,reason,code?,comments?[]}
//	gmpp.plan.apply    {P, planId, partial?}       -> {result: api.ApplyResult {files[],patches,update}}   write; a plan with refusals only with partial;
//	                  "not-found" for a plan that is spent, stale (the project changed since) or unknown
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
