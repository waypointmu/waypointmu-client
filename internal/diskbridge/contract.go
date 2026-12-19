// SPDX-License-Identifier: GPL-3.0-or-later

// Package diskbridge is the desktop app's File Manager backend: the real file system, but only
// inside folders the player granted, with a JSON contract the page calls through one binding
// (App.DiskCall, app_disk.go).
//
// # The contract
//
// Every call is a method name and a JSON object of parameters; every reply is a Reply:
//
//	{"ok":true,"data":<result>}
//	{"ok":false,"error":{"code":"outside-root","message":"...","path":"../x"}}
//
// Paths from the page are ROOT-RELATIVE with "/" ("" and "." are the root itself); a root is named
// by its id (Root.ID), never by its absolute path. The TypeScript DiskBridge interface mirrors the
// table below one to one (camelCase method names are the wire names):
//
//	caps                                   -> {capabilities:[...]}
//	roots.list                             -> Root[]
//	roots.pick                             -> {root: Root | null}  native folder picker, then grant (cancelled: null); not for package callers
//	roots.remove   {root}                  -> {}            forgets the grant; files stay on disk
//	list           {root,path}             -> Entry[]       sorted by name
//	stat           {root,path}             -> Entry
//	read           {root,path}             -> ReadResult    refused above MaxBytes (too-large)
//	write          {root,path,content,encoding?,expectModTime?,parents?} -> Entry   atomic
//	mkdir          {root,path,parents?}    -> Entry
//	rename         {root,from,to}          -> Entry         inside one root; refuses to replace (exists)
//	remove         {root,path,recursive?}  -> {}            permanent
//	trash          {root,path}             -> {where:"system"|"app", id?}  to the Trash (see "Trash" below)
//	trash.list     {}                      -> TrashItem[]   the app trash's items this caller may see
//	trash.restore  {id,to?:{root,path},rename?} -> Entry    back to where it was (or to); exists unless rename
//	trash.purge    {id}                    -> {}            permanent
//	trash.empty    {olderThanDays?}        -> {removed:n}   permanent, only the caller's visible items
//	reveal         {root,path}             -> {}            shows it in Finder/Explorer
//	watch          {root}                  -> {}            starts "disk:change" events for the root
//	unwatch        {root}                  -> {}
//	gmpp.*                                 -> see package gmppsvc
//
// Change events arrive as the Wails event "disk:change" with a Change payload. They are coalesced:
// one Change per quiet moment, at most MaxChangesPerBatch paths, then Overflow (rescan the root).
//
// # Trash
//
// Trash works on all three systems: the macOS Trash (NSFileManager), the Windows Recycle Bin
// (SHFileOperationW, fixed local drives only) and the freedesktop.org Trash on Linux (home trash, or
// the volume's .Trash/<uid> or .Trash-<uid>). Policy.Trash chooses: "auto" (default) uses the system
// Trash when it works for the path and the app's own trash otherwise; "system" never falls back; "app"
// always uses the app trash (files/<id>/<name> + info/<id>.json in ~/.wpmu/trash, or in
// <volume top>/.wpmu-trash-<uid> for an item on another volume). The result says where it went.
// Nothing is ever copied, and nothing is deleted when a trash cannot be done. "unsupported" means
// exactly: the system Trash cannot take it (no Trash on the volume or drive, a path over the Windows
// limit, a network or removable drive, a 32-bit Windows build) and the policy does not allow the app
// trash, or the app trash would have to copy across volumes. The app trash has a size cap (policy
// trashMaxBytes, 2 GiB by default: "trash-full", nothing deleted to make room) and an optional
// age limit (trashMaxAgeDays; expired items are purged on trash and list). caps lists trash.*
// under "trash": {mode, effective, methods, maxBytes?}: show the Trash view only when methods is not empty.
// An item whose record is lost is listed as an orphan (orphan:true; only to unrestricted callers)
// and restores with an explicit "to". A restore target is checked by the caller's policy like any path.
//
// TrashItem {id,name,originalRoot,originalPath,deletedAt(ms),size,kind:file|dir|link,caller?,orphan?}
//
// # Policy (who may do what)
//
// A Policy (policy.go) is chosen per caller BY THE HOST, never by the page: App.DiskCall is the
// built-in File Manager and gets ModeOS; any other caller (a package with fs:read/fs:write grants)
// reaches the same methods through Dispatcher.CallAs with a ModeRoots policy limited to its grants
// (PolicyFromGrants). Parameters named policy, mode, readOnly... in a call are ignored. The page reads
// its own effective policy with caps:
//
//	caps -> {capabilities:[...], policy:{mode:"os"|"roots", readOnly, maxBytes?, deny?:[glob], trashOnRemove, symlinks:"follow-inside"|"refuse"|"os",
//	  trash:"auto"|"system"|"app", trashMaxBytes?, trashMaxAgeDays?}, trash:{mode, effective, methods:[trash.*], maxBytes?}}
//
// so the UI can hide what the policy forbids (no write buttons when readOnly). In ModeOS the roots are
// "home" (the user's home folder) and "fs" (the top of the file system), plus any granted folders;
// every other path the OS allows is "fs" with a root-relative path ("Users/me/x.txt"). The shape
// (root id + root-relative "/" path) is unchanged, so the TypeScript client needs nothing new but
// the codes permission, read-only and denied, the policy in caps, and the watcher's change.who.
//
// Granting a root is a user action: only roots.pick (the native folder panel) adds one. No call
// takes an absolute path from the page.
package diskbridge

import (
	"errors"
	"fmt"
	"io/fs"
)

// Capability names this backend declares (ui-common caps.ts: 'diskFiles', 'projectFolder', 'revealFile').
const (
	CapDiskFiles     = "diskFiles"
	CapProjectFolder = "projectFolder"
	CapRevealFile    = "revealFile"
)

// Code is a typed error code the page can switch on.
type Code string

// The error codes.
const (
	CodeNotGranted  Code = "not-granted"  // the root id is not a granted root (or was removed)
	CodeOutsideRoot Code = "outside-root" // "..", an absolute path, or a link that leaves the root; or the root itself where that is meaningless
	CodeInvalidPath Code = "invalid-path" // NUL, a special file (device, socket, fifo), a directory where a file is needed or the reverse
	CodeNotFound    Code = "not-found"
	CodeExists      Code = "exists"
	CodeNotEmpty    Code = "not-empty"
	CodeTooLarge    Code = "too-large"
	CodeConflict    Code = "conflict"        // write: the file changed since expectModTime
	CodeUnsupported Code = "unsupported"     // not available on this OS or in this build
	CodeDisabled    Code = "disabled"        // the diskFiles capability is off
	CodePermission  Code = "permission"      // the OS refused (file permissions), or the caller may not do this
	CodeReadOnly    Code = "read-only"       // the caller's policy forbids changes
	CodeDenied      Code = "denied"          // the path matches the caller's deny list
	CodeTrashFull   Code = "trash-full"      // the app trash is at its size cap; nothing was deleted to make room
	CodeBadRequest  Code = "bad-request"     // unknown method or unreadable parameters
	CodeGmpp        Code = "gmpp"            // the gmpp library returned an error
	CodeBusy        Code = "busy"            // gmpp live: another call holds the store or the session; try again when it is done
	CodeCancelled   Code = "cancelled"       // gmpp live: gmpp.cancel (or the call's own timeout) ended the call
	CodeNoSession   Code = "no-session"      // gmpp live: no open game session to run on
	CodeConnLost    Code = "connection-lost" // gmpp live: the game connection dropped during the call
	CodePanic       Code = "panic"           // a panic was caught; the process is fine
	CodeIO          Code = "io"              // anything else the OS said
)

// Error is a typed, JSON-serialisable error.
type Error struct {
	Code    Code   `json:"code"`
	Message string `json:"message"`
	Path    string `json:"path,omitempty"` // the page's path, as it sent it
}

func (e *Error) Error() string {
	if e.Path != "" {
		return fmt.Sprintf("%s: %s (%s)", e.Code, e.Message, e.Path)
	}
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

// Is lets errors.Is(err, fs.ErrNotExist / fs.ErrExist) work on a typed error, as libraries expect.
func (e *Error) Is(target error) bool {
	switch e.Code {
	case CodeNotFound:
		return target == fs.ErrNotExist
	case CodeExists:
		return target == fs.ErrExist
	}
	return false
}

func errf(c Code, path, format string, a ...any) *Error {
	return &Error{Code: c, Path: path, Message: fmt.Sprintf(format, a...)}
}

// AsError returns err as an *Error (any other error becomes CodeIO).
func AsError(err error) *Error {
	var e *Error
	if errors.As(err, &e) {
		return e
	}
	return &Error{Code: CodeIO, Message: err.Error()}
}

// Reply is what every call returns to the page.
type Reply struct {
	OK    bool   `json:"ok"`
	Data  any    `json:"data,omitempty"`
	Error *Error `json:"error,omitempty"`
}

// Root is a folder the player granted.
type Root struct {
	ID   string `json:"id"`
	Name string `json:"name"` // the folder's own name, for display
	Path string `json:"path"` // absolute, cleaned; for display only: calls never take it
}

// Kinds of an Entry.
const (
	KindFile  = "file"
	KindDir   = "dir"
	KindLink  = "link"  // a symbolic link that cannot be followed inside the root (broken or leaving it)
	KindOther = "other" // a device, socket or fifo: listed, never read or written
)

// Entry is one file or folder.
type Entry struct {
	Name    string `json:"name"`
	Path    string `json:"path"` // root-relative, "/" separated; "" is the root
	Kind    string `json:"kind"`
	Size    int64  `json:"size"`
	ModTime int64  `json:"modTime"`        // Unix milliseconds
	Mode    uint32 `json:"mode"`           // permission bits
	Link    bool   `json:"link,omitempty"` // the name is a symbolic link (Kind is what it leads to inside the root)
}

// ReadResult is a file's bytes. Encoding is "utf8" when the bytes are valid UTF-8, else "base64".
type ReadResult struct {
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	ModTime  int64  `json:"modTime"`
	Encoding string `json:"encoding"`
	Content  string `json:"content"`
}

// WriteRequest is the write call. Encoding is "utf8" (default) or "base64".
type WriteRequest struct {
	Root     string `json:"root"`
	Path     string `json:"path"`
	Content  string `json:"content"`
	Encoding string `json:"encoding,omitempty"`
	// ExpectModTime, when set, makes the write fail with CodeConflict if the file now has another
	// modification time (Unix ms): the editor's "changed on disk" check. 0 means "no check".
	ExpectModTime int64 `json:"expectModTime,omitempty"`
	// Parents creates the missing folders first.
	Parents bool `json:"parents,omitempty"`
}

// Change ops.
const (
	OpCreate = "create"
	OpModify = "modify"
	OpRemove = "remove"
)

// PathChange is one changed path of a Change.
type PathChange struct {
	Path string `json:"path"`
	Op   string `json:"op"`
}

// Change is a coalesced batch of changes of a watched root (the event "disk:change").
type Change struct {
	Root    string       `json:"root"`
	Changes []PathChange `json:"changes,omitempty"`
	// Overflow: too much changed or the tree is too big to follow: rescan the root.
	Overflow bool `json:"overflow,omitempty"`
	// Gone: the root folder no longer exists; the watch has stopped.
	Gone bool `json:"gone,omitempty"`
	// Who is the caller that asked to watch (empty for the File Manager's own).
	Who string `json:"who,omitempty"`
}

// Limits.
const (
	DefaultMaxBytes    = 32 << 20 // read and write cap
	MaxChangesPerBatch = 500
	MaxWatchEntries    = 20000
)

// DiskBridge is the Go shape of the contract (the TypeScript DiskBridge mirrors it). *Bridge implements it.
type DiskBridge interface {
	Roots() []Root
	RemoveRoot(id string) error
	List(root, path string) ([]Entry, error)
	Stat(root, path string) (Entry, error)
	Read(root, path string) (ReadResult, error)
	Write(WriteRequest) (Entry, error)
	Mkdir(root, path string, parents bool) (Entry, error)
	Rename(root, from, to string) (Entry, error)
	Remove(root, path string, recursive bool) error
	Trash(root, path string) error
	Reveal(root, path string) error
	Watch(root string) error
	Unwatch(root string) error
}
