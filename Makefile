# The WaypointMU Client (Wails v2 desktop app). Requires Go 1.27 and Node >= 20. The engine is the
# tagged github.com/waypointmu/waypointmu module (no replace, no committed go.work). Inside a checkout
# that has a go.work next to this folder (../go.work: the engine's checkout and our forks) the build uses
# that workspace, so unreleased engine code builds; `make build GOWORK=off` builds against the tagged
# modules only (a release build), and GOWORK=<file> picks another workspace.
#
# The Wails CLI (v2.10.2) is built into .tools/wails from tools/wails with this Go: a CLI built
# with an older Go cannot load Go 1.27 packages. WAILS=... uses another one.
WAILS       ?= .tools/wails
MACOS_MIN_FLAG ?= -mmacosx-version-min=14.0
# The UI is in two repositories checked out beside this one: waypointmu-ui-common and
# waypointmu-ui-desktop. It is built in the desktop one and its dist is copied into frontend/dist here, which is what main.go embeds. UI=<folder> uses another checkout.
UI          ?= ../waypointmu-ui-desktop
UI_COMMON   ?= ../waypointmu-ui-common
FRONTEND    := $(UI)
# -m below: wails would run `go mod tidy`, which cannot see unpublished packages of a workspace engine
GOWORK ?= $(if $(wildcard ../go.work),$(abspath ../go.work),off)
export GOWORK

# Speech to text is opt-in at compile time (waypointmu docs/design/18, B4): every build here sets it.
# A plain `go build` leaves it out and the window then shows no microphone.
SPEECH_TAGS := wpmu_speech

.PHONY: sign publish-mac dev build installer-windows exe-windows package-linux frontend help-fixture test test-go test-frontend lint lint-go lint-frontend run clean

.tools/wails: tools/wails/go.mod tools/wails/go.sum
	cd tools/wails && go build -o ../../.tools/wails github.com/wailsapp/wails/v2/cmd/wails

# A live window with hot reload of the frontend (Go changes rebuild and restart it). The window
# reaches the engine through window.go.main.App directly, so no bindings are generated.
dev: $(FRONTEND)/node_modules $(WAILS)
	CGO_CFLAGS="$(MACOS_MIN_FLAG)" CGO_LDFLAGS="$(MACOS_MIN_FLAG)" $(WAILS) dev -skipbindings -tags $(SPEECH_TAGS)

BUILD_COMMIT := $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)$(shell git diff --quiet 2>/dev/null || echo -dirty)
BUILD_TIME := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
# The version comes from version/ and git (scripts/version.sh); override with make build VERSION=1.2.3
VERSION ?= $(shell ./scripts/version.sh 2>/dev/null || echo dev)
ifeq ($(VERSION),)
VERSION := dev
endif
# DEV=1 makes a test build (tag devbuild: no self-update, test home folder). Never for a release.
ifeq ($(DEV),1)
override SPEECH_TAGS := $(SPEECH_TAGS),devbuild
endif
BUILD_LDFLAGS = -X main.version=$(VERSION) -X main.buildCommit=$(BUILD_COMMIT) -X main.buildTime=$(BUILD_TIME) \
  -X main.buildSource=$(shell ./scripts/version.sh source) \
  -X main.engineSource=$(if $(filter off,$(GOWORK)),,$(shell ./scripts/version.sh source ../waypointmu))

# The signed packages that come with the client (engine/shipped.go): copied from the package repository
# checkout beside this one into the app's libs folder. A newer file there wins; the player's data folder
# overrides them all. SHIPPED= builds without any.
# The base set: the libraries both clients need at every start (cairn-gtf, help) and the object editor.
# Left out: mudlet-lua (only Mudlet mode uses it, downloaded when a world needs it) and cairn-lua/cairn-js
# (cairn is compiled in).
# waypoint-favlayouts is shipped so it is the client's own (an Official extension: only those may hold ui:worlds, which it needs); a
# copy that only came from the registry is not.
SHIPPED_NAMES ?= cairn-gtf help object-editor-client layout-core waypoint-art-kit waypoint-chat waypoint-vitals waypoint-mapper waypoint-favlayouts waypoint-room waypoint-contrib waypoint-quickbar
# only the newest release of each (a repository keeps older ones; the bundle ships one). sort -V: 0.2.12 is newer than 0.2.9
SHIPPED ?= $(foreach n,$(SHIPPED_NAMES),$(shell ls ../packages/packages/$(n)-[0-9]*.mudcpk 2>/dev/null | sort -V | tail -n 1))

# No TF script is in the program: cairn-gtf holds the standard library from 0.2, so a package built
# with an older one would start with no commands.
CHECK_STD = @case "$(SHIPPED)" in *cairn-gtf-0.1.*) echo "../packages has no cairn-gtf 0.2 or newer: publish it before building" >&2; exit 1;; esac

# The frontend first (so //go:embed all:frontend/dist is real), then the app. On macOS the bundle
# is build/bin/WaypointMU.app.
build: frontend $(WAILS)
	$(CHECK_STD)
	# macOS 14 is the oldest the desktop app supports (Apple supports 14, 15 and 26). Wails would otherwise build for 10.13 and
	# warn on every use of the Speech framework (speech/apple). The floor is also in build/darwin/Info.plist.
	# Finder's Get Info shows wails.json's productVersion: the numbers of this build's version (0.4.1-alpha.3 shows as 0.4.1), put back after.
	cp wails.json wails.json.keep
	python3 -c 'import json,re,sys;m=re.match(r"(\d+)\.(\d+)\.(\d+)",sys.argv[1]);p=json.load(open("wails.json"));p["info"]["productVersion"]=".".join(m.groups()) if m else p["info"]["productVersion"];json.dump(p,open("wails.json","w"),indent=2)' "$(VERSION)"
	CGO_CFLAGS="$(MACOS_MIN_FLAG)" CGO_LDFLAGS="$(MACOS_MIN_FLAG)" $(WAILS) build -m -trimpath -s -skipbindings -tags $(SPEECH_TAGS) -ldflags "$(BUILD_LDFLAGS)"; r=$$?; mv wails.json.keep wails.json; exit $$r
	@if [ -d build/bin/waypointmu-client.app ]; then rm -rf build/bin/WaypointMU.app; mv build/bin/waypointmu-client.app build/bin/WaypointMU.app; echo "built build/bin/WaypointMU.app"; fi
	@if [ -d build/bin/WaypointMU.app ] && [ -n "$(SHIPPED)" ]; then mkdir -p build/bin/WaypointMU.app/Contents/Resources/libs && rm -f build/bin/WaypointMU.app/Contents/Resources/libs/*.mudcpk && cp $(SHIPPED) build/bin/WaypointMU.app/Contents/Resources/libs/; fi
	@# Wails makes the bundle's icon by scaling appicon.png; the iconutil set has the simpler 16/32 px drawings
	@if [ -d build/bin/WaypointMU.app ] && [ -f build/darwin/iconfile.icns ]; then cp build/darwin/iconfile.icns build/bin/WaypointMU.app/Contents/Resources/iconfile.icns; fi

# Packages (there is no CI here, so they are made locally).
# Windows: the NSIS installer build/bin/WaypointMU-amd64-installer.exe (needs makensis on
# PATH; build/windows/installer/project.nsi says why the libraries are left to the first start).
# The SHIPPED packages are staged in build/windows/libs and the installer puts them in $$INSTDIR\libs.
installer-windows: frontend $(WAILS)
	$(CHECK_STD)
	rm -rf build/windows/libs && mkdir -p build/windows/libs
	@if [ -n "$(SHIPPED)" ]; then cp $(SHIPPED) build/windows/libs/; fi
	# The installer and Add/Remove Programs show wails.json's productVersion: set it to this build's version for the
	# build (0.2.0-alpha.24 shows as 0.2.24: three numeric parts are all Windows takes) and put the file back after.
	cp wails.json wails.json.keep
	python3 -c 'import json,re,sys;v=sys.argv[1];m=re.match(r"(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.(\d+))?",v);a,b,c,n=m.groups();p=json.load(open("wails.json"));p["info"]["productVersion"]=f"{a}.{b}.{n or c}";json.dump(p,open("wails.json","w"),indent=2)' "$(VERSION)"
	$(WAILS) build -m -trimpath -s -skipbindings -platform windows/amd64 -nsis -tags $(SPEECH_TAGS) -ldflags "$(BUILD_LDFLAGS)"; r=$$?; mv wails.json.keep wails.json; exit $$r

# Windows, the program alone: build/bin/WaypointMU.exe (what the release publishes as
# WaypointMU-<version>-windows-amd64.exe). No installer, no NSIS; the version is in the file as for the installer build.
exe-windows: frontend $(WAILS)
	cp wails.json wails.json.keep
	python3 -c 'import json,re,sys;v=sys.argv[1];m=re.match(r"(\d+)\.(\d+)\.(\d+)(?:-[a-z]+\.(\d+))?",v);a,b,c,n=m.groups();p=json.load(open("wails.json"));p["info"]["productVersion"]=f"{a}.{b}.{n or c}";json.dump(p,open("wails.json","w"),indent=2)' "$(VERSION)"
	$(WAILS) build -m -trimpath -s -skipbindings -platform windows/amd64 -tags $(SPEECH_TAGS) -ldflags "$(BUILD_LDFLAGS)"; r=$$?; mv wails.json.keep wails.json; exit $$r

# Linux: WaypointMU-<version>-linux-amd64.tar.gz with the program, install.sh, the .desktop
# entry and the icon (install.sh puts them in ~/.local). Build it on Linux with libgtk-3-dev and
# libwebkit2gtk-4.0-dev; where only webkit2gtk-4.1 exists (Ubuntu 24.04 and later) add WAILS_TAGS=webkit2_41.
WAILS_TAGS ?=
LINUX_PKG = WaypointMU-$(VERSION)-linux-amd64
package-linux: frontend $(WAILS)
	$(CHECK_STD)
	$(WAILS) build -m -trimpath -s -skipbindings -platform linux/amd64 -tags "$(SPEECH_TAGS)$(if $(WAILS_TAGS), $(WAILS_TAGS))" -ldflags "$(BUILD_LDFLAGS)"
	rm -rf build/bin/$(LINUX_PKG) && mkdir -p build/bin/$(LINUX_PKG)
	cp build/bin/WaypointMU build/linux/install.sh build/linux/WaypointMU.desktop build/bin/$(LINUX_PKG)/
	cp build/appicon.png build/bin/$(LINUX_PKG)/WaypointMU.png
	cp -R build/linux/icons build/bin/$(LINUX_PKG)/icons
	@if [ -n "$(SHIPPED)" ]; then mkdir -p build/bin/$(LINUX_PKG)/libs && cp $(SHIPPED) build/bin/$(LINUX_PKG)/libs/; fi
	tar -C build/bin -czf build/bin/$(LINUX_PKG).tar.gz $(LINUX_PKG)

# The client without its window, for WaypointMU Studio's Preview (internal/app/previewhost.go).
.PHONY: preview-host
preview-host: frontend
	go build -o build/bin/waypointmu-client-preview .

frontend: $(FRONTEND)/node_modules
	cd $(FRONTEND) && npm run build
	find frontend/dist -mindepth 1 ! -name .gitkeep -delete
	cp -R $(FRONTEND)/dist/. frontend/dist/

$(FRONTEND)/node_modules: $(UI_COMMON)/package.json
	cd $(FRONTEND) && npm run setup

# The help (the same pages wpmu shows) is the "help" library package, installed like the other libraries and
# read at run time (engine.ReadHelpPackage, frontend help/load.ts); nothing of it is bundled. testdata/libs/help
# is the release this client requires at least (engine.HelpMinVersion), with its manifest beside it: the tests
# read it. make help-fixture WPK=../waypointmu-libs/dist/help-0.1.1.wpk (and set HelpMinVersion to that version)
help-fixture:
	@test -n "$(WPK)" || { echo "WPK is required"; exit 2; }
	rm -fr testdata/libs/help
	rm -f testdata/libs/help-*.manifest.json
	mkdir -p testdata/libs/help && cd testdata/libs/help && tar -xf $(abspath $(WPK))
	v=$$(python3 -c 'import json;print(json.load(open("testdata/libs/help/manifest.json"))["version"])') && \
	  mv testdata/libs/help/manifest.json testdata/libs/help-$$v.manifest.json
	rm -fr $(UI_COMMON)/testdata/libs/help && cp -R testdata/libs/help $(UI_COMMON)/testdata/libs/help
	cd $(FRONTEND) && npm run help:build

test: test-go test-frontend

test-go:
	go test -race ./...

test-frontend: $(FRONTEND)/node_modules
	cd $(UI_COMMON) && npm test
	cd $(FRONTEND) && npm test

lint: lint-go lint-frontend

lint-go:
	@test -z "$$(gofmt -l main.go bind.go internal)" || (gofmt -l main.go bind.go internal && echo "gofmt needed" && exit 1)
	go vet . ./internal/...

lint-frontend: $(FRONTEND)/node_modules
	cd $(UI_COMMON) && npm run typecheck && npm run lint
	cd $(FRONTEND) && npm run typecheck

run: build
	open build/bin/WaypointMU.app

# Sign the built app with the Developer ID certificate, notarize it with Apple and staple the ticket (build/darwin/sign.sh).
# make sign NOTARIZE=0 signs only. Needs the certificate and the notarytool keychain profile described in that script.
sign:
	build/darwin/sign.sh $(if $(filter 0,$(NOTARIZE)),--no-notarize)

# Put the signed app in a disk image, sign and notarize that, and write its checksum (build/darwin/dmg.sh). Run make sign first.
# Nothing is uploaded. make dmg NOTARIZE=0 skips the notarization.
dmg:
	build/darwin/dmg.sh $(if $(filter 0,$(NOTARIZE)),--no-notarize)

# Build, sign, notarize and upload the macOS app to the GitHub release of the latest tag (or TAG=vX.Y.Z); CI does not build macOS.
# build/darwin/publish.sh --help lists its options; make publish-mac ARGS=--no-upload builds without uploading.
publish-mac:
	build/darwin/publish.sh $(TAG) $(ARGS)

clean:
	rm -rf build/bin
