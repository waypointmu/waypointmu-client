package app

import (
	"encoding/json"
	"testing"

	"github.com/waypointmu/waypointmu/front/gui"
)

// The window asks Slots for the initial state of a session's slots: an empty list (never null, the
// window maps null to nothing but a script would not) before the engine is up and for a session
// that has none.
func TestSlotsBinding(t *testing.T) {
	got, err := (&App{}).Slots("console")
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("no engine: %v %v", got, err)
	}
	a, _, id := relayAppEmit(t, func(string, any) {})
	got, err = a.Slots(id)
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("no entries: %v %v", got, err)
	}
	if b, _ := json.Marshal(got); string(b) != "[]" {
		t.Fatalf("json %s", b)
	}
}

// A click on a slot button comes back as an Activation on the pseudo tree wpmu-slot and stays in this
// window's engine, also in a tab attached from a relay (never forwarded to the relay as a tree click).
func TestSlotClickActivatesLocally(t *testing.T) {
	a, _, id := relayAppEmit(t, func(string, any) {})
	act := gui.Activation{Tree: "wpmu-slot", Event: "click",
		Value: map[string]any{"package": "none", "slot": "input.above", "entry": "x", "item": "n"}}
	if err := a.Activate(id, act); err != nil {
		t.Fatalf("slot click: %v", err)
	}
}
