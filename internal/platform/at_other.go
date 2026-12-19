//go:build !windows && !darwin && !linux

package platform

import "runtime"

func collectRaw() rawAT { return rawAT{Platform: runtime.GOOS} }
