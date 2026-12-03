# The WaypointMU Client (Wails v2 desktop app). Requires Go 1.27 and Node >= 20. The engine is the
# tagged github.com/itsnotyoutoday/waypointmu module (no replace, no committed go.work).
#
# The Wails CLI (v2.10.2) is built into .tools/wails from tools/wails with this Go: a CLI built
# with an older Go cannot load Go 1.27 packages. WAILS=... uses another one.
WAILS       ?= .tools/wails
FRONTEND    := frontend
export GOWORK := off

.PHONY: dev build frontend test test-go test-frontend lint lint-go lint-frontend run clean

.tools/wails: tools/wails/go.mod tools/wails/go.sum
	cd tools/wails && go build -o ../../.tools/wails github.com/wailsapp/wails/v2/cmd/wails

# A live window with hot reload of the frontend (Go changes rebuild and restart it). The window
# reaches the engine through window.go.main.App directly, so no bindings are generated.
dev: $(FRONTEND)/node_modules $(WAILS)
	$(WAILS) dev -skipbindings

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
	$(WAILS) build -s -skipbindings -ldflags "$(BUILD_LDFLAGS)"
	@if [ -d build/bin/waypointmu-client.app ]; then rm -rf build/bin/WaypointMU.app; mv build/bin/waypointmu-client.app build/bin/WaypointMU.app; echo "built build/bin/WaypointMU.app"; fi

frontend: $(FRONTEND)/node_modules
	cd $(FRONTEND) && npm run build

$(FRONTEND)/node_modules: $(FRONTEND)/package.json
	cd $(FRONTEND) && npm install
	@touch $@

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
