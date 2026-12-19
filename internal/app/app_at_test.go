package app

import (
	"encoding/json"
	"testing"
)

func TestAssistiveTechnologiesBinding(t *testing.T) {
	b, err := json.Marshal((&App{}).AssistiveTechnologies())
	if err != nil || len(b) == 0 {
		t.Fatalf("marshal: %v", err)
	}
}
