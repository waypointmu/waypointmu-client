# The WaypointMU Client (Wails v2 desktop app). Requires Go 1.27 and Node >= 20. The engine is the
# tagged github.com/itsnotyoutoday/waypointmu module (no replace, no committed go.work).
#
# The Wails CLI (v2.10.2) is built into .tools/wails from tools/wails with this Go: a CLI built
# with an older Go cannot load Go 1.27 packages. WAILS=... uses another one.
WAILS       ?= .tools/wails
FRONTEND    := frontend
export GOWORK := off

# Speech to text is opt-in at compile time (waypointmu docs/design/18, B4): every build here sets it.
# A plain `go build` leaves it out and the window then shows no microphone.
SPEECH_TAGS := wpmu_speech

.PHONY: dev build installer-windows package-linux frontend help-sync test test-go test-frontend lint lint-go lint-frontend run clean

.tools/wails: tools/wails/go.mod tools/wails/go.sum
	cd tools/wails && go build -o ../../.tools/wails github.com/wailsapp/wails/v2/cmd/wails

# A live window with hot reload of the frontend (Go changes rebuild and restart it). The window
# reaches the engine through window.go.main.App directly, so no bindings are generated.
dev: $(FRONTEND)/node_modules $(WAILS)
	$(WAILS) dev -skipbindings -tags $(SPEECH_TAGS)

BUILD_COMMIT := $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)$(shell git diff --quiet 2>/dev/null || echo -dirty)
BUILD_TIME := $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
# The version comes from the newest git tag (v0.1.0 -> 0.1.0); override with make build VERSION=1.2.3
VERSION ?= $(shell git describe --tags --dirty 2>/dev/null | sed 's/^v//' || echo dev)
ifeq ($(VERSION),)
VERSION := dev
endif
BUILD_LDFLAGS = -X main.version=$(VERSION) -X main.buildCommit=$(BUILD_COMMIT) -X main.buildTime=$(BUILD_TIME)

# The frontend first (so //go:embed all:frontend/dist is real), then the app. On macOS the bundle
# is build/bin/WaypointMU.app.
build: frontend $(WAILS)
	$(WAILS) build -s -skipbindings -tags $(SPEECH_TAGS) -ldflags "$(BUILD_LDFLAGS)"
	@if [ -d build/bin/waypointmu-client.app ]; then rm -rf build/bin/WaypointMU.app; mv build/bin/waypointmu-client.app build/bin/WaypointMU.app; echo "built build/bin/WaypointMU.app"; fi
	@# Wails makes the bundle's icon by scaling appicon.png; the iconutil set has the simpler 16/32 px drawings
	@if [ -d build/bin/WaypointMU.app ] && [ -f build/darwin/iconfile.icns ]; then cp build/darwin/iconfile.icns build/bin/WaypointMU.app/Contents/Resources/iconfile.icns; fi

# Packages (squatClient built these in CI; there is no CI here, so they are made locally).
# Windows: the NSIS installer build/bin/waypointmu-client-amd64-installer.exe (needs makensis on
# PATH; build/windows/installer/project.nsi says why the libraries are left to the first start).
installer-windows: frontend $(WAILS)
	$(WAILS) build -s -skipbindings -platform windows/amd64 -nsis -tags $(SPEECH_TAGS) -ldflags "$(BUILD_LDFLAGS)"

# Linux: waypointmu-client-<version>-linux-amd64.tar.gz with the program, install.sh, the .desktop
# entry and the icon (install.sh puts them in ~/.local). Build it on Linux with libgtk-3-dev and
# libwebkit2gtk-4.0-dev; where only webkit2gtk-4.1 exists (Ubuntu 24.04 and later) add WAILS_TAGS=webkit2_41.
WAILS_TAGS ?=
LINUX_PKG = waypointmu-client-$(VERSION)-linux-amd64
package-linux: frontend $(WAILS)
	$(WAILS) build -s -skipbindings -platform linux/amd64 -tags "$(SPEECH_TAGS)$(if $(WAILS_TAGS), $(WAILS_TAGS))" -ldflags "$(BUILD_LDFLAGS)"
	rm -rf build/bin/$(LINUX_PKG) && mkdir -p build/bin/$(LINUX_PKG)
	cp build/bin/waypointmu-client build/linux/install.sh build/linux/waypointmu-client.desktop build/bin/$(LINUX_PKG)/
	cp build/appicon.png build/bin/$(LINUX_PKG)/waypointmu-client.png
	cp -R build/linux/icons build/bin/$(LINUX_PKG)/icons
	tar -C build/bin -czf build/bin/$(LINUX_PKG).tar.gz $(LINUX_PKG)

frontend: $(FRONTEND)/node_modules
	cd $(FRONTEND) && npm run build

$(FRONTEND)/node_modules: $(FRONTEND)/package.json
	cd $(FRONTEND) && npm install
	@touch $@

# The shared help (the same pages wpmu shows) is the github.com/itsnotyoutoday/waypointmu/help module at the
# version in go.mod. This copies its topics into the window's help; commit the result. A Go test fails when the
# copy and the module differ. `npm run help:build` (run by dev, build and test) then regenerates the index.
help-sync:
	@go mod download github.com/itsnotyoutoday/waypointmu/help
	@d=$$(go list -m -f '{{.Dir}}' github.com/itsnotyoutoday/waypointmu/help) && test -d "$$d/topics" && \
	  mkdir -p frontend/src/help/shared/topics && \
	  find frontend/src/help/shared/topics -name '*.md' -delete && \
	  cp "$$d"/topics/*.md frontend/src/help/shared/topics/ && cp "$$d/tf-manual-topics.txt" frontend/src/help/shared/ && \
	  chmod u+w frontend/src/help/shared/topics/*.md frontend/src/help/shared/tf-manual-topics.txt && \
	  echo "help-sync: $$(ls frontend/src/help/shared/topics | wc -l | tr -d ' ') topics from $$d"

test: test-go test-frontend

test-go:
	go test -race ./...

test-frontend: $(FRONTEND)/node_modules
	cd $(FRONTEND) && npm test

lint: lint-go lint-frontend

lint-go:
	@test -z "$$(gofmt -l *.go internal)" || (gofmt -l *.go internal && echo "gofmt needed" && exit 1)
	go vet . ./internal/...

lint-frontend: $(FRONTEND)/node_modules
	cd $(FRONTEND) && npm run typecheck && npm run lint

run: build
	open build/bin/WaypointMU.app

clean:
	rm -rf build/bin
