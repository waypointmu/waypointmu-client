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
//	gmpp.session.list {identify?=false}          -> {"sessions": [Session], "current": "" | id}
//	                  every game connection the app holds (not those a relay holds), the id of the one in front, and
//	                  for each the Session as below (+ worldId?): the identity only where it is already known, or found
//	                  for each connected session that has none when identify is true (3 commands against its quota);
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
//	gmpp.standing{P, verifyWrites?, noText?, unchanged?, game?, base?, build?, baseFromExisting?=true}
//	                                              -> {report: api.StandingReport, fetch: FetchSummary}
//	                  baseFromExisting: when the store holds no base snapshot or build record of the game, BASE is the
//	                  project's own existing/ texts of the tracked objects (a reference game's original), noted in notes.
//	gmpp.discover {P} -> {discovery: api.Discovery}
//	                  the dbrefs the project's own files name (created.minc defines; the targets of existing/ and
//	                  changes/ sets), each {object, dbref, names?, sources[created|existing|changes], files?, tracked};
//	                  counts, tracked, new. Offline: no game is asked and nothing is tracked (gmpp.add does that).
//	gmpp.suggestDefines {P, session?, objects?[], maxFlags?=3}
//	                                              -> {suggestion: api.DefineSuggestion}
//	                  matches a define set to the game on that session with read-only probes (the objects created.minc
//	                  names exist? the game's texts of the tracked and discovered objects against every combination of
//	                  the switches the project tests): {defines, add[], remove[], same, role?, created, reasons[],
//	                  candidates[{name,flags,defines,units,equal,differ,absent,score,chosen?}], fetched[], problems?}.
//	                  Nothing is written; gmpp.options.set puts the answer in force. A long call (job fields).
//	gmpp.match {P, session?, objects?[], names?{"#N":"name"}, extra?[], candidates?[], noLookup?, maxFetch?, existing?}
//	                                              -> {match: api.MatchReport}
//	                  proposes which object of the game is each project object, by similarity (no baseline needed): the
//	                  same dbref when its attributes are alike, else the best candidate (name lookup of the hints, or the
//	                  candidates given). objects[] of the report: {project, name?, attrs, status:"same"|"matched"|
//	                  "ambiguous"|"none", game?, gameName?, confidence, auto, identical, different, absent, extra,
//	                  sameAttrs?, differAttrs?, absentAttrs?, extraAttrs?, alternatives?[{game,name,confidence,...}]};
//	                  counts, auto, identity, read[], problems?, notes?. Reads only; a long call (job fields).
//	gmpp.recognise {P, session?, maxObjects?=20}  -> {recognition: api.Recognition}
//	                  is the game the one existing/ came from? Reads a spread of at most maxObjects of the objects existing/ names
//	                  and compares each attribute with existing/'s text: {class:"original"|"close"|"other", identical, similar,
//	                  total, sampled, found, candidates, differing[{object,attr,kind:"changed"|"missing",sim?}], differingTotal,
//	                  objects[] (every object existing/ names: the identity map for gmpp.match.adopt source "existing"),
//	                  problems?, summary}. Reads only; a long call (job fields).
//	gmpp.match.adopt {P, session?, game?, map{"#A":"#B"}, source?:"game"|"existing", name?, role?, force?}
//	                                              -> {adopted: api.AdoptResult, game: api.GameProfile}
//	                  records the confirmed mapping: the matched texts become games/<id>/base (coverage: objects, in the
//	                  project's dbrefs) and the profile keeps map. gmpp.sync and gmpp.standing then read the game through
//	                  the profile's map; gmpp.upload.plan with that game is refused (problem kind "mapped-dbrefs") while
//	                  the map is not the identity. A long call (job fields); needs write permission.
//	gmpp.baseline.status {P, game?}                -> {status: api.BaselineStatus, store: bool, game?: {id, hasBaseline, snapshot?, objects, created?, moves}}
//	                  existing/ is the working view of ONE game's baseline: status says which game the folder shows
//	                  (labeled, game, snapshot, created, files) and which files were edited by hand (edited[], missing[]).
//	                  hasFiles: existing/ has files and no label yet (the next bind takes them as the project's own game).
//	gmpp.baseline.bind {P, game?, edited?:""|"keep"|"discard"} -> {bind: api.BindBaselineResult}
//	                  binds the folder to the game the project is bound to: the folder's game is saved in the store (its
//	                  files are checked against their hashes; hand edits: keep = a new snapshot of that game, discard =
//	                  dropped, "" = nothing changes and outcome is "needs-choice" with edited[]), the game's baseline is
//	                  written into existing/ (outcome "switched"; "unchanged" when it shows it; "no-baseline" when the
//	                  game has none: existing/ still shows the earlier game), existing/ALL.mush is regenerated, changes/
//	                  is never touched. The result also carries the game's profile (defines, dbref map) and the files
//	                  written and removed. game "": nothing changes. Needs write permission.
//	gmpp.baseline.adoptExisting {P, game, name?, role?} -> {adopted: api.AdoptFolderResult}
//	                  the files of existing/ as they are become the baseline of the game (verbatim, nothing rewritten, the folder
//	                  labelled as the game's; the label it had stays in the store). For a game gmpp.recognise says is the one
//	                  existing/ was taken from. Reads no game; needs write permission.
//	gmpp.baseline.create {P, session?, game, objects?[], edited?} -> {created: api.CreateBaselineResult}
//	                  reads the project's tracked and discovered objects (or objects) through the session, read-only,
//	                  makes them the game's baseline (a refresh is a NEW snapshot laid over the earlier one, with diff
//	                  saying what changed), splits them into existing/ (one file per object) and labels the folder.
//	                  A long call (job fields); needs write permission.
//	gmpp.baseline.restore {P, files?[]}            -> {restored: string[]}
//	                  puts hand-edited or missing files of existing/ back as the baseline writes them.
//	gmpp.baseline.compare {P, game}                -> {diff: api.SnapshotDiff | null}
//	                  what the last move of the game's baseline changed (the earlier snapshot against the current one).
//	gmpp.cache.get {P, kind, key} -> {found, at?, payload?}   gmpp.cache.put {P, kind, key, payload} -> {at}
//	gmpp.cache.clear {P, kind?} -> {removed}   gmpp.cache.fingerprint {P} -> {fingerprint}
//	                  the editor's derived-data cache (cache.go): outside the project, per project folder, disposable,
//	                  File Manager caller only; the folder is <settings folder>/cache/projects/<hash>/<kind>-<hash>.json.
//	gmpp.upload.plan {P, entry?, argv?[], mincPath?, game?, onceAnchor?, chunkSize?, buildId?, trailer?,
//	                  recreate?{name:bool}, adopt?{name:"#N"}, passwords?{name:str}, session?}
//	                                              -> {planId, compiled:{commands,creates,diagnostics?,fatal?}, schedule: api.UploadSchedule}
//	                  (no game commands are sent; passwords stay in memory; the plan is kept 16 plans deep)
//	                  entry: the main file of the build (project-relative; default the project's first root). argv: umpp's
//	                  own flags, as the UI types them: -DNAME[=v], -Idir / -I dir, -uf, -w, -b, -imacros f, --game g,
//	                  --compat umpp, --minc f. The line made is the project's -D and -I, then argv, then --minc (mincPath),
//	                  then entry. An argv that names an input file itself (the older form) is used as it is, and then
//	                  entry is "bad-request"; so is a flag umpp does not have (the message names it: "argv: unknown flag
//	                  -Q") or one that means nothing in a plan (-h -v -e -ds -tf), or a flag missing its value. -DINSTALL
//	                  therefore turns on the #ifdef INSTALL branch of the plan. The plan compiles the SAVED files (unlike
//	                  gmpp.output, which also reads the unsaved buffers).
//	                  users?{pattern?,aliases?,defaultUser?,userMap?{script:game},requireAccount?}: cobradeploy's account rules
//	                  applied to the build before planning (api.ApplyUploadUsers: every marker becomes
//	                  `\COBRALAUNCH_USER: <game account>`, the default user runs the code before the first marker, blank
//	                  chunks go; its problems join the schedule's); a bad pattern is "bad-request".
//	                  maxReplies?: the reply lines a step keeps (0: 50, negative: all; UploadOptions.MaxReplies), so an
//	                  install's `NAME | #dbref` table is not cut.
//	                  (the result of every finished run is kept by its job id, 8 deep, for gmpp.extractMinc)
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
//	gmpp.reloadAll{P}                              -> api.FileUpdate (diagnostics [])   drops every unsaved buffer (tested)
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
//	gmpp.config.set {P, patch, token?}             -> see the workbench calls below (SetConfig); gmpp.add/remove change the objects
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

// The workbench calls (preprocessed output, defines, includes, symbols, check, dry run, options and
// the project file's settings). None needs a game session; any caller may read, the ones marked
// "write" need a caller that may write (else "read-only"). P = {root, dir} as above, so the entry
// file of a build is "entry" (the build's own "root" would collide with P.root); it defaults to the
// project's first root, and any file of the project may be named. Every call builds from the open
// project's text, UNSAVED BUFFERS (gmpp.updateFile) included.
//
// BuildOptions ("options", a what-if build for this call only, the project is not changed):
//
//	{ defines?[]"NAME"|"NAME=value", include?[], flags?{strict,wordBoundaries,blankSuppress,imacros},
//	  overrides?{name:value}, now?(RFC 3339), game?, compat?, generatedMinc? }
//
// a field that is absent keeps the project's, one that is present (even []) replaces it.
// MarkerOptions ("markers"): {pattern?, aliases?, defaultUser?, userMap?{script:game}}; by default only
// `\COBRALAUNCH_USER: Name` splits the output into accounts.
//
// Jobs. output, defines, check and dryrun build the project: they run as jobs (id? timeoutMs? as the
// long calls above, cancel with gmpp.cancel) that reply {id, status, ...the result}. A job that ends
// within 50 ms emits NO progress event; one that outlasts it emits "start", "preprocess" 0/1 (output),
// "defines"/"check"/"dryrun" 0/1, then the 1/1 of the phase and "done" ("gmpp:progress" as above).
// The build itself cannot be interrupted: a cancel replies "cancelled" and the worker ends alone.
//
//	gmpp.output {P, id?, entry?, options?, markers?, range?{from,to}, trailer?=false, includeLines?=false}
//	      -> {id, status, root, generation, cached, took(ns), tookMs, total(bytes of the text), lineCount, commandCount,
//	          counts{commands,errors,warnings}, fatal, problems[{severity,message,file?,line?,includedFrom?,fatal?}],
//	          stderr, markers[{command,line,kind:"user"|"gmpp",user?,game?,verb?,payload?,file?,srcLine?}],
//	          chunks[{user,marker,first,last,commands,line,game?}], defines[], include[], own, firstLine,
//	          lines?[OutLine], linesMore?}
//	      The id IS the job id (the caller's, else generated) and names the output kept on the host: the full
//	      api.Output (a megabyte for the space tree), the 8 most recent per open project and caller, the same id
//	      again replaces it, closing the project or revoking the root drops them. range cuts the output to those
//	      commands (indexes): lines are then numbered as in the whole output (firstLine). includeLines adds the
//	      first 2000 lines (linesMore says there are more). chunks[0] with user "" and marker -1 is the code
//	      before the first marker.
//	      OutLine {n(1-based, whole-output numbering), text, command(index, -1 for none), user?, line?(the source line
//	               of the first run), origin?{file,line,col,endLine,endCol}}
//	gmpp.output.lines {id, from?=first, count?=200 (max 2000)}
//	      -> {id, lines:[OutLine], total(lines), firstLine, next(the from of the next page), done}
//	gmpp.output.commands {id, from?=0 (a command index), count?=200 (max 2000)}
//	      -> {id, commands:[{index,line,endLine,kind:"attr-set"|"other"|"trailer",object?,attr?,text(at most 4096 bytes),
//	          truncated?,bytes(whole length),source:[SourceRange],user?,marker?:"user"|"gmpp",overridden?,tooLong?,unit}],
//	          listed, total, next(a command index, -1 at the end)}
//	gmpp.output.locate {id, line, col?=1} -> {id, line, found, command, source:[SourceRange of the command], user?, includedFrom?,
//	          file?, srcLine?, srcCol?, exact?, marker?, markerKind?, markerOwn?}   (file/srcLine/srcCol: Output.Locate; exact:
//	          the bytes are the typed ones)
//	          A `\COBRALAUNCH_USER:` / `\GMPP:` line is found: marker true, markerKind "user"|"gmpp", at its own source
//	          position (Output.Markers: file, srcLine; markerOwn true) or, for a marker that has none, the origin of the
//	          next command that has one (markerOwn false; exact false).
//	gmpp.output.linesAt {id, file, line} -> {id, file, line, lines:[first output line of each command made from it],
//	          positions:[{line,endLine,command}]}
//	      an id that is gone (evicted, project closed, another caller's) is "not-found" with a message that says to build again.
//
//	gmpp.defines {P, entry?, guesses?=false, ignoredNames?[], defineNames?[], definePatterns?[]} -> {id,status, ...DefinesReport}
//	      DefinesReport {root,generation,defined[],tested[],notDefined[],guesses[],attributes[],summary}; guesses is the
//	      heuristic list of undefined capitalised names (35 ms on the 5 000-command tree) and is empty unless asked.
//	      "options" (BuildOptions: defines, include, flags, overrides replace the project's) is a WHAT-IF: a second,
//	      throw-away project handle is opened over the same files (unsaved buffers included) with the project's
//	      configuration changed by the options and entry as its only root; the open project is not touched and nothing
//	      is written. Cost: one whole-project load per call (the scan of every file depends on the defines), so the UI
//	      should not call it per keystroke. game, compat, generatedMinc and now are not carried over (they change what a
//	      build emits, not what it reads). Without options, entry must be a root of the project; an entry that is no
//	      root is answered the same way (a what-if with that root).
//	gmpp.includes {P, entry?, options?} -> IncludeTree {root,generation,node,files,missing,ambiguous,cycles,off,outside}   (as defines)
//	gmpp.offlines {P, file, entry?, options?} -> {file, ranges:[{from,to}], whatIf?}   1-based inclusive lines a branch not taken
//	      switches off; as defines: with options or an entry that is not the project's only root, the ranges are those of a
//	      what-if build of that root (whatIf true), else the project's own.
//	gmpp.projectFor (service.go) {root, path} -> api.ProjectRef + {hasProjectFile, configRel?}: found/hasProjectFile say a
//	      gmpp-project.json owns the path; configPath is that file relative to the granted root (empty when none), configRel
//	      relative to the project folder (always "gmpp-project.json" when found, empty otherwise).
//	Cost of the editing pair. gmpp.updateFile and gmpp.lint are cheap and idempotent: updateFile brings the model current
//	      incrementally and replies with the file's diagnostics, lint only reads the model. A whole-project lint is kept per open
//	      project by (generation, confidence, kind): a lint right after an updateFile of the same generation, for any file, is
//	      answered from that and costs nothing; a new generation or other options lint again.
//	gmpp.symbolAt {P, file, line, col} -> SymbolInfo {kind,name,line,col,endCol,definition?,definitions?,value?,detail?,uses?}
//	gmpp.definitionOf {P, name, entry?} -> {name, found, sites:[DefineSite]}
//	gmpp.usesOf {P, name, entry?} -> {name, count, uses:[{file,line,kind:"define"|"undef"|"test"|"expansion"}]}
//	gmpp.suggestRoots {P} -> {roots:[RootCandidate]}   the folder dir need not hold a project
//	gmpp.check {P, entry?, options?, markers?, maxLine?, needAccount?} -> {id,status, ...CheckSummary}
//	      CheckSummary {root,generation,outputBytes,outputLines,commands,total,attributes,overridden,objects[{object,commands}],
//	      created[],once[],chunks[],markers,tooLong[],problems[],errors,warnings,fatal,blocked[],took,text}
//	gmpp.dryrun {P, entry?, options?, markers?, pace?{ratePerSec,burst,exempt,...}, requireAccount?, chunkSize?}
//	      -> {id,status, text, estimate{ms,seconds}, commands, problems[], generation}: api.DryRun over an UploadSchedule made
//	      from the same compile (accounts applied as the upload would; creations (#create) are not planned here).
//
//	gmpp.options.get {P} -> {options: OptionsChange{generation,changed,rebuilt,...,defines[],include[],roots[],dirty,units},
//	      flags, overrides{}, presets{name:{defines,include,note}}, activePreset}
//	gmpp.options.set {P, patch} (write) -> OptionsChange     in memory only (no reopen, nothing written; "dirty" says the file
//	      differs); patch = OptionsPatch {roots?[],include?[],defines?[],removeDefines?[],addDefines?[],flags?,
//	      overrides?{name:value|null},activePreset?,presets?{name:{...}|null}}; a bad one (empty define name ...) is "bad-request".
//	      Reopening the folder (gmpp.add/remove, gmpp.close) forgets it unless it was saved.
//	gmpp.config.plan {P, patch?} -> ConfigPlan {path,exists,before,after,changed,reformats,fields[],token}   a patch is applied
//	      as options.set first (so it needs write access); the file is not written.
//	gmpp.config.save {P, token} (write) -> {saved, plan}   writes the options the handle holds, atomically (temp file and
//	      rename through the bridge); "conflict" when the file is not the one the token was made from: plan again.
//	      NOTE the file is written from the handle's options: keys that were added to it by hand after the open are in plan.fields.
//	gmpp.config.set {P, patch, token?} (write) -> {change: OptionsChange, plan: ConfigPlan, saved}   SetConfig: options.set,
//	      plan and save in one step. With token (an earlier config.plan's) a file that changed since is "conflict" and nothing
//	      is changed; without it the write is made over whatever the file holds now.
//	gmpp.extractMinc {P, steps?[StepResult] | uploadResultId?, path, overwrite?=false, guard?} (write)
//	      -> {written, overwrote?, path, bytes?, names:[{name,dbref}], reason?}   path is relative to the project folder; it
//	      writes the `#define NAME #dbref` include file from the `NAME | #dbref` reply lines. An existing file is "exists"
//	      and untouched unless overwrite:true; no such lines is written:false with the reason. uploadResultId is the id
//	      of a gmpp.upload.run (the host keeps the last 8 results per caller; else "not-found").

// Highlighting (syntax highlighting as data; the vocabulary of classes and flags is gmpp's docs/highlight.md).
// No game session. With "file" the call reads the open project (any caller that may read the file); with
// "text" and no file it is a pure function of the text: no project, no root, and no policy beyond the
// caller's identity (the object editor and any package caller may use it). Both calls run behind the panic guard.
//
//	gmpp.highlight {P?, file?, text?, dialect?="auto"|"mush"|"lisp"|"umpp", defines?[], deprecated?[],
//	                range?{fromLine,toLine}, state?, maxBytes?, checkpointEvery?, markUnclosed?}
//	      -> {file?, generation?, tokens:[{s,e,us,ue,c,f?,d?,r?}], classesVersion, partial?, fromLine, toLine, state,
//	          checkpoints?[{line,offset,state}], took(ns), tookMs}
//	      Needs file (a path of the project P={root,dir}, root-relative) or text (or both: text is then read in place of the
//	      file's, the project is not changed; an unsaved buffer from gmpp.updateFile is what a file call reads without it).
//	      Token: s,e = byte offsets (end exclusive); us,ue = the same in UTF-16 code units (what a JavaScript string and
//	      CodeMirror index by); c = class name; f = flag bitset, absent when 0: unknown 1, deprecated 2, dynamic 4,
//	      off 8, lazy 16, broken 32, dropped 64; d = bracket depth, absent when 0; r = reference (function: index
//	      into gmpp's function table, command: into its command names, macro-use: byte offset of the macro name in its
//	      #define in this text), absent for none. Tokens are sorted and never overlap; text no token covers is plain.
//	      classesVersion is 1; it changes when a class is added, renamed or removed.
//	      With file, the project supplies: the macros of the build (the defines report of the first root: active options and
//	      preset, -D values, source #defines, function-like macros; the set is closed, so a bare name in an #if that no
//	      macro has is flagged unknown) and the off lines (gmpp.offlines' own, for the project's text; for a text given with
//	      the call, the project's scanner over it). "defines" ("NAME", "NAME=value", "F(a,b)=body") replaces the project's
//	      macros; on a pure call it sets the macros the text's #if/#ifdef are evaluated with (the branch not taken is
//	      flag off); a pure call without defines marks no off lines. deprecated: function (lower case) and macro names to flag.
//	      range{fromLine,toLine} (1-based, inclusive) keeps only the tokens that touch those lines; the text before them is
//	      still read for the state. state: the text starts at a logical line with that state (a window): the state of an
//	      earlier result, as returned. maxBytes: longer text reads coarsely (0: 1 MiB, negative: no limit); partial says it
//	      did. A text over the bridge's size cap is "too-large". checkpointEvery n: also return the state at the start of
//	      every nth logical line. markUnclosed: flag as broken the [ { ( nothing closes (whole-text runs only; off by default
//	      so incremental results equal full ones). fromLine/toLine in the result: the lines the tokens cover; state: the state at the
//	      start of the next line (plain JSON; send it back as is). took is the library's call plus the project's lookup.
//	gmpp.highlight.lines {P?, file?, text?, dialect?, defines?[], deprecated?[], maxBytes?, checkpointEvery?, fromLine, toLine, state}
//	      -> as gmpp.highlight (tokens of the logical lines that hold fromLine..toLine; the last one may reach past toLine)
//	      Incremental re-highlighting: text is the WHOLE text (offsets are in it), state the state at the start of fromLine, which
//	      must be the first line of a logical line (a checkpoint's line, or the next line after a previous result's toLine).
//	      Re-highlight from the last checkpoint at or before the edited line; stop when the returned state Equals the one the
//	      earlier run had at that line (the tokens are then the same from there on), else go on to the end. Same options as the run
//	      that made the state (defines, dialect). fromLine < 1, toLine < fromLine, or a state that is not one is "bad-request".
//	      A missing file is "not-found"; a file outside the root "outside-root"; unreadable ones the bridge's own codes.
